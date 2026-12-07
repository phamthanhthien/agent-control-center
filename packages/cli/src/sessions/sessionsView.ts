import { existsSync } from 'node:fs';
import path from 'node:path';
import {
  getParentSession,
  getSession,
  listMcpCalls,
  listSubagentSessions,
  listSessionEvents,
  listSessionFiles,
  listSessions,
  openDatabase,
  type AccDatabase,
  type SessionFilter,
} from '@acc/db';
import { accHome } from '../commands/engine.js';
import { flagValues, parseArgs } from '../args.js';
import { ingestNow } from './sessions.js';

// @acc/db does not export its row types, so derive them from the read API.
export type AgentSessionRow = Awaited<ReturnType<typeof listSessions>>[number];
export type AgentEventRow = Awaited<ReturnType<typeof listSessionEvents>>[number];
export type AgentSessionFileRow = Awaited<ReturnType<typeof listSessionFiles>>[number];
export type McpCallRow = Awaited<ReturnType<typeof listMcpCalls>>[number];

const UNITS: Record<string, number> = { m: 60_000, h: 3_600_000, d: 86_400_000, w: 7 * 86_400_000 };

/** `7d`, `12h`, `2w`, `30m` or an ISO date, relative to `now`. */
export function parseSince(value: string, now = Date.now()): string {
  const match = /^(\d+)([mhdw])$/.exec(value.trim());
  if (match) return new Date(now - Number(match[1]) * (UNITS[match[2] ?? 'd'] ?? 0)).toISOString();
  const time = Date.parse(value);
  if (Number.isNaN(time)) throw new Error(`--since expects 7d, 12h, 2w, 30m or an ISO date, got "${value}"`);
  return new Date(time).toISOString();
}

export interface SessionsListOptions {
  ws?: string;
  target?: string;
  status?: string;
  since?: string;
  noRules?: boolean;
  locked?: boolean;
  /** Also list imported sub-agent runs (hidden by default). */
  subagents?: boolean;
  limit?: number;
}

export function toFilter(options: SessionsListOptions, now = Date.now()): SessionFilter {
  return {
    workspaceId: options.ws,
    targetId: options.target,
    status: options.status,
    since: options.since ? parseSince(options.since, now) : undefined,
    noRules: options.noRules,
    locked: options.locked,
    includeSubagents: options.subagents,
    limit: options.limit,
  };
}

function withDb<T>(fn: (db: AccDatabase) => Promise<T>, empty: T): Promise<T> {
  const file = path.join(accHome(), 'acc.db');
  if (!existsSync(file)) return Promise.resolve(empty);
  const db = openDatabase(file);
  return fn(db).finally(() => db.$sqlite.close());
}

function freshSpool(): void {
  try {
    ingestNow();
  } catch {
    // Reading old data is still useful when the spool cannot be ingested.
  }
}

export function sessionsList(options: SessionsListOptions = {}, now = Date.now()): Promise<AgentSessionRow[]> {
  freshSpool();
  return withDb((db) => listSessions(db, toFilter(options, now)), []);
}

export interface SessionDetail {
  session: AgentSessionRow;
  events: AgentEventRow[];
  files: AgentSessionFileRow[];
  mcpCalls: McpCallRow[];
  /** Sub-agent runs of this session (imported). */
  subagents: AgentSessionRow[];
  /** The session this one is a sub-agent run of, when it is stored. */
  parent: AgentSessionRow | null;
}

/** One session by full id or by a unique id prefix. Null when nothing matches. */
export function sessionDetail(id: string): Promise<SessionDetail | null> {
  freshSpool();
  return withDb<SessionDetail | null>(async (db) => {
    let session = await getSession(db, id);
    if (!session) {
      const matches = (await listSessions(db, { limit: 5000, includeSubagents: true })).filter((row) => row.id.startsWith(id));
      if (matches.length > 1) throw new Error(`id prefix "${id}" matches ${matches.length} sessions; use more characters`);
      session = matches[0] ?? null;
    }
    if (!session) return null;
    return {
      session,
      events: await listSessionEvents(db, session.id),
      files: await listSessionFiles(db, session.id),
      mcpCalls: await listMcpCalls(db, { sessionId: session.id }),
      subagents: await listSubagentSessions(db, session),
      parent: await getParentSession(db, session),
    };
  }, null);
}

/** Token columns of a session as `in 1,200  out 300  cache read 5,000  cache write 100  reasoning 20`; null when the source had none. */
export function formatTokens(
  row: Pick<AgentSessionRow, 'tokensInput' | 'tokensOutput' | 'tokensCacheRead' | 'tokensCacheWrite' | 'tokensReasoning'>
): string | null {
  const parts: [string, number | null][] = [
    ['in', row.tokensInput],
    ['out', row.tokensOutput],
    ['cache read', row.tokensCacheRead],
    ['cache write', row.tokensCacheWrite],
    ['reasoning', row.tokensReasoning],
  ];
  const known = parts.filter((part): part is [string, number] => part[1] !== null);
  return known.length > 0 ? known.map(([name, value]) => `${name} ${value.toLocaleString('en-US')}`).join('  ') : null;
}

const pad = (value: string | number, width: number): string => String(value).padEnd(width);

/** Input + output + cache tokens in one number for the list; `-` when the source had no usage. */
function tokenTotal(row: AgentSessionRow): string {
  const values = [row.tokensInput, row.tokensOutput, row.tokensCacheRead, row.tokensCacheWrite];
  return values.every((value) => value === null) ? '-' : values.reduce<number>((sum, value) => sum + (value ?? 0), 0).toLocaleString('en-US');
}

export function formatSessions(rows: AgentSessionRow[]): string {
  if (rows.length === 0) return 'no sessions';
  const lines = [
    [
      pad('ID', 12),
      pad('TARGET', 12),
      pad('WORKSPACE', 16),
      pad('STATUS', 8),
      pad('STARTED', 17),
      pad('TURNS', 5),
      pad('TOOLS', 5),
      pad('EDITS', 5),
      pad('RULES', 5),
      pad('LOCKED', 6),
      'TOKENS',
    ].join(' '),
  ];
  for (const row of rows) {
    lines.push(
      [
        pad(row.id.slice(-10), 12),
        pad(row.targetId, 12),
        pad(row.workspaceId, 16),
        pad(row.status, 8),
        pad(row.startedAt.slice(0, 16).replace('T', ' '), 17),
        pad(row.turns, 5),
        pad(row.toolCalls, 5),
        pad(row.fileEdits, 5),
        pad(row.rulesSource, 5),
        pad(row.lockedEdits > 0 ? String(row.lockedEdits) : '-', 6),
        tokenTotal(row),
      ].join(' ')
    );
  }
  return lines.join('\n');
}

/** Shell rows show the program (and subcommand) the hook stored; the tool name (`execute_bash`) is only a fallback. */
export function eventTool(event: AgentEventRow): string | null {
  if (event.type === 'shell.exec' && event.metaJson) {
    try {
      const meta = JSON.parse(event.metaJson) as { program?: unknown; sub?: unknown };
      if (typeof meta.program === 'string' && meta.program) {
        return typeof meta.sub === 'string' && meta.sub ? `${meta.program} ${meta.sub}` : meta.program;
      }
    } catch {
      // Fall back to the tool name below.
    }
  }
  return event.tool;
}

function label(event: AgentEventRow): string {
  const detail = [eventTool(event), event.path].filter(Boolean).join(' ');
  const flag = event.ok === false ? ' FAILED' : '';
  const took = event.durationMs === null ? '' : ` (${(event.durationMs / 1000).toFixed(1)}s)`;
  return `${event.ts.slice(11, 19)}  ${pad(event.type, 16)} ${detail}${flag}${took}`.trimEnd();
}

export function formatSessionDetail(detail: SessionDetail): string {
  const { session, events, files, mcpCalls, subagents, parent } = detail;
  const tokens = formatTokens(session);
  const lines = [
    `${session.id}  ${session.targetId}${session.surface !== 'unknown' ? ` (${session.surface})` : ''}  ${session.workspaceId}  ${session.status}`,
    ...(session.subagentLabel
      ? [`sub-agent: ${session.subagentLabel}${parent ? `  of ${parent.id}` : session.parentNativeId ? `  of ${session.parentNativeId} (not imported)` : ''}`]
      : []),
    `started ${session.startedAt}${session.endedAt ? `  ended ${session.endedAt}${session.endReason ? ` (${session.endReason})` : ''}` : ''}`,
    `branch ${session.gitBranch ?? '-'}  rules ${session.rulesSource}${session.rulesVersion ? ` @${session.rulesVersion}` : ''}  spec ${session.specFeature ?? '-'}`,
    `turns ${session.turns}  tools ${session.toolCalls} (${session.toolFailures} failed)  edits ${session.fileEdits}  mcp ${session.mcpCalls}  locked edits ${session.lockedEdits}`,
    `tokens ${tokens ?? '-'}`,
    '',
    'Timeline',
    ...(events.length > 0 ? events.map((event) => `  ${label(event)}`) : ['  (no events)']),
  ];
  if (subagents.length > 0) {
    lines.push('', 'Sub-agents');
    for (const run of subagents)
      lines.push(`  ${pad(run.id, 28)} ${pad(run.subagentLabel ?? '', 28)} ${pad(run.turns, 3)} turns  tokens ${formatTokens(run) ?? '-'}`);
  }
  if (files.length > 0) {
    lines.push('', 'Files');
    for (const file of files) lines.push(`  ${pad(file.path, 48)} ${file.edits} edits${file.locked ? '  LOCKED' : file.managed ? '  managed' : ''}`);
  }
  if (mcpCalls.length > 0) {
    lines.push('', 'MCP calls');
    for (const call of mcpCalls) lines.push(`  ${call.ts.slice(11, 19)}  ${call.tool}${call.artifactIdsJson ? ` ${call.artifactIdsJson}` : ''}`);
  }
  return lines.join('\n');
}

/** `acc sessions [filters]` and `acc sessions show <id>`. Ingest and prune are handled by the caller. */
export async function sessionsCommand(args: string[]): Promise<string> {
  const parsed = parseArgs(args, ['ws', 'target', 'since', 'status', 'limit']);
  const json = parsed.flags.json === true;
  if (parsed.positional[0] === 'show') {
    const id = parsed.positional[1];
    if (!id) throw new Error('Usage: acc sessions show <id> [--json]');
    const detail = await sessionDetail(id);
    if (!detail) throw new Error(`no session ${id}`);
    return json ? JSON.stringify(detail, null, 2) : formatSessionDetail(detail);
  }
  const limit = flagValues(parsed, 'limit')[0];
  const rows = await sessionsList({
    ws: flagValues(parsed, 'ws')[0],
    target: flagValues(parsed, 'target')[0],
    status: flagValues(parsed, 'status')[0],
    since: flagValues(parsed, 'since')[0],
    noRules: parsed.flags['no-rules'] === true,
    locked: parsed.flags.locked === true,
    subagents: parsed.flags.subagents === true,
    limit: limit ? Number(limit) : undefined,
  });
  return json ? JSON.stringify(rows, null, 2) : formatSessions(rows);
}
