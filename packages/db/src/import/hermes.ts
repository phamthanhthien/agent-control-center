import { existsSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { toPosix } from '@acc/core';
import {
  ACTIVE_MS,
  asText,
  fillTimes,
  isRecord,
  lastTs,
  onlyTemporary,
  parseJson,
  skip,
  type ImportedSession,
  type ReaderContext,
  type Step,
} from './common.js';

/*
 * Hermes Agent (Nous Research) keeps every session in one SQLite file, `<hermes home>/state.db` (WAL, FTS5). The home is
 * `$HERMES_HOME`, else `~/.hermes` (`%LOCALAPPDATA%\hermes` on Windows); a named profile has its own home under
 * `<root>/profiles/<name>/`. Documented schema (version 31 at the time of writing):
 *   sessions  id, source (cli, acp, telegram, subagent, cron, ...), parent_session_id, model, model_config (JSON), title,
 *             started_at / ended_at (epoch seconds, REAL), cwd, message_count, ...
 *   messages  id, session_id, role (user | assistant | tool | system), content, tool_call_id, tool_calls (JSON text, an OpenAI
 *             style list of { id, function: { name, arguments } }), tool_name, timestamp (epoch seconds), active (0 for the
 *             rows an in-place compaction archived), reasoning (not read), ...
 * A compression split starts a child session with `parent_session_id` set to the one it continues; the chain is read as ONE
 * ACC session keyed by the id of its first session. A delegated sub-agent (`source = 'subagent'`, or `_delegate_from` in
 * `model_config`) is also a child row but is not part of the person's conversation, so it is skipped.
 * Sources: https://hermes-agent.nousresearch.com/docs/developer-guide/session-storage
 *          https://hermes-agent.nousresearch.com/docs/user-guide/features/acp (profile and ACP session notes)
 * The file is copied to a temp folder and opened read-only. Columns and tables are checked before they are read, so a newer or
 * older schema loses a field instead of failing; anything unknown is ignored and a bad session never stops the others.
 */

interface SessionRow {
  id: string;
  source?: string;
  parent?: string;
  title?: string;
  model?: string;
  cwd?: string;
  modelConfig?: string;
  startedMs: number | null;
  endedMs: number | null;
}

export interface MessageRow {
  role: string;
  content: unknown;
  toolCalls?: string;
  toolCallId?: string;
  toolName?: string;
  tsMs: number | null;
}

type ToolStep = Extract<Step, { kind: 'tool' }>;

/** Epoch seconds (the documented unit) or milliseconds, to ms. */
function toMs(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  return Math.round(value > 1e11 ? value : value * 1000);
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/** Plain text of a message `content`: a string, or a list of `{ type: text, text }` parts (a multimodal turn). */
function contentText(content: unknown): string {
  if (typeof content === 'string') {
    const trimmed = content.trimStart();
    if (trimmed.startsWith('[{')) {
      const parsed = parseJson(content);
      if (Array.isArray(parsed)) return contentText(parsed);
    }
    return content;
  }
  if (!Array.isArray(content)) return '';
  return content
    .map((part) => (isRecord(part) && typeof part.text === 'string' ? part.text : typeof part === 'string' ? part : ''))
    .filter(Boolean)
    .join('\n');
}

/** A tool result is usually a JSON string. It failed when it carries an `error` or a non-zero `exit_code`. */
function toolResult(raw: string): { output: string; ok?: boolean } {
  const trimmed = raw.trimStart();
  if (!trimmed.startsWith('{')) return { output: raw };
  const value = parseJson(raw);
  if (!isRecord(value)) return { output: raw };
  const code = typeof value.exit_code === 'number' ? value.exit_code : typeof value.exitCode === 'number' ? value.exitCode : undefined;
  const failed = (value.error !== undefined && value.error !== null && value.error !== '') || (code !== undefined && code !== 0) || value.success === false;
  return { output: raw, ok: !failed };
}

/** Turn the messages of one conversation, oldest first, into steps. Exported for tests. Never throws on a bad row. */
export function parseHermesMessages(messages: MessageRow[]): Step[] {
  const steps: Step[] = [];
  const tools = new Map<string, ToolStep>();
  for (const message of messages) {
    const body = contentText(message.content);
    if (message.role === 'user') {
      if (body.trim()) steps.push({ kind: 'prompt', ts: message.tsMs, text: body });
    } else if (message.role === 'assistant') {
      if (body.trim()) steps.push({ kind: 'reply', ts: message.tsMs, text: body });
      const calls = message.toolCalls ? parseJson(message.toolCalls) : undefined;
      if (!Array.isArray(calls)) continue;
      for (const call of calls) {
        if (!isRecord(call)) continue;
        const fn = isRecord(call.function) ? call.function : call;
        const name = text(fn.name);
        if (!name) continue;
        const raw = fn.arguments;
        const input = typeof raw === 'string' ? (parseJson(raw) ?? raw) : raw;
        const id = text(call.id) ?? text(call.call_id) ?? `tool-${steps.length}`;
        const step: ToolStep = { kind: 'tool', ts: message.tsMs, id, name, ...(input === undefined ? {} : { input }) };
        tools.set(id, step);
        steps.push(step);
      }
    } else if (message.role === 'tool') {
      const step = message.toolCallId ? tools.get(message.toolCallId) : undefined;
      if (!step) continue;
      const result = toolResult(typeof message.content === 'string' ? message.content : asText(message.content));
      step.output = result.output;
      if (result.ok !== undefined) step.ok = result.ok;
    }
  }
  return steps;
}

function columnsOf(db: DatabaseSync, table: string): Set<string> {
  // `table` is always a literal from this file.
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  return new Set(rows.map((row) => row.name));
}

function pick(columns: Set<string>, wanted: string[]): string[] {
  return wanted.filter((name) => columns.has(name));
}

function isDelegate(row: SessionRow): boolean {
  return row.source === 'subagent' || (row.modelConfig?.includes('_delegate_from') ?? false);
}

/** The state.db files of the home and of every named profile under it. */
function stateFiles(home: string): string[] {
  const files: string[] = [];
  const main = path.join(home, 'state.db');
  if (existsSync(main)) files.push(main);
  const profiles = path.join(home, 'profiles');
  let names: string[] = [];
  try {
    names = readdirSync(profiles).sort();
  } catch {
    // No profiles folder.
  }
  for (const name of names) {
    const file = path.join(profiles, name, 'state.db');
    if (existsSync(file)) files.push(file);
  }
  return files;
}

function readSessions(db: DatabaseSync): SessionRow[] | null {
  const columns = columnsOf(db, 'sessions');
  if (!columns.has('id')) return null;
  const names = pick(columns, ['id', 'source', 'parent_session_id', 'title', 'model', 'cwd', 'model_config', 'started_at', 'ended_at']);
  const rows = db.prepare(`SELECT ${names.join(', ')} FROM sessions`).all() as Record<string, unknown>[];
  return rows
    .filter((row) => typeof row.id === 'string' && row.id !== '')
    .map((row) => ({
      id: row.id as string,
      source: text(row.source),
      parent: text(row.parent_session_id),
      title: text(row.title),
      model: text(row.model),
      cwd: text(row.cwd),
      modelConfig: text(row.model_config),
      startedMs: toMs(row.started_at),
      endedMs: toMs(row.ended_at),
    }));
}

function readMessages(db: DatabaseSync, sessionId: string): MessageRow[] {
  const columns = columnsOf(db, 'messages');
  if (!columns.has('session_id') || !columns.has('role')) return [];
  const names = pick(columns, ['id', 'role', 'content', 'tool_calls', 'tool_call_id', 'tool_name', 'timestamp']);
  // Rows an in-place compaction archived (`active = 0`) repeat what the retained generation holds.
  const active = columns.has('active') ? ' AND (active IS NULL OR active != 0)' : '';
  const order = columns.has('timestamp') ? 'timestamp, ' : '';
  const rows = db
    .prepare(`SELECT ${names.join(', ')} FROM messages WHERE session_id = ?${active} ORDER BY ${order}${columns.has('id') ? 'id' : 'rowid'}`)
    .all(sessionId) as Record<string, unknown>[];
  return rows.map((row) => ({
    role: String(row.role ?? ''),
    content: row.content,
    toolCalls: text(row.tool_calls),
    toolCallId: text(row.tool_call_id),
    toolName: text(row.tool_name),
    tsMs: toMs(row.timestamp),
  }));
}

/** Follow `parent_session_id` up to the first session of the chain. Stops on a cycle or a parent that is not in the file. */
function rootOf(row: SessionRow, byId: Map<string, SessionRow>): SessionRow {
  const seen = new Set<string>();
  let current = row;
  while (current.parent && !seen.has(current.id)) {
    seen.add(current.id);
    const parent = byId.get(current.parent);
    if (!parent || isDelegate(parent)) break;
    current = parent;
  }
  return current;
}

function titleOf(steps: Step[]): string | undefined {
  const first = steps.find((step) => step.kind === 'prompt');
  return first ? first.text.replace(/\s+/g, ' ').trim().slice(0, 100) || undefined : undefined;
}

export function* readHermes(context: ReaderContext): Generator<ImportedSession> {
  const files = stateFiles(context.paths.hermesHome);
  for (const [index, file] of files.entries()) {
    const label = path.relative(context.paths.hermesHome, file) || 'state.db';
    let copy: string | null = null;
    let db: DatabaseSync | null = null;
    try {
      copy = context.temp.copyDb(file, `hermes-${index}`);
      db = new DatabaseSync(copy, { readOnly: true });
      const sessions = readSessions(db);
      if (!sessions) {
        context.stats.errors.push(`${label}: no sessions table`);
        continue;
      }
      const byId = new Map(sessions.map((row) => [row.id, row]));
      const chains = new Map<string, SessionRow[]>();
      for (const row of sessions) {
        if (isDelegate(row)) {
          skip(context.stats, 'sub-agent');
          continue;
        }
        const root = rootOf(row, byId);
        chains.set(root.id, [...(chains.get(root.id) ?? []), row]);
      }
      for (const [rootId, members] of chains) {
        context.stats.found += 1;
        try {
          if (context.known('hermes', rootId)) continue;
          members.sort((a, b) => (a.startedMs ?? 0) - (b.startedMs ?? 0) || a.id.localeCompare(b.id));
          const seen = new Set<string>();
          const messages: MessageRow[] = [];
          for (const member of members) {
            for (const message of readMessages(db, member.id)) {
              // A rotated child can carry rows over from its parent: keep one copy.
              const key = `${message.role}\u0000${message.tsMs ?? ''}\u0000${message.toolCallId ?? ''}\u0000${typeof message.content === 'string' ? message.content : asText(message.content)}`;
              if (seen.has(key)) continue;
              seen.add(key);
              messages.push(message);
            }
          }
          const steps = parseHermesMessages(messages);
          const stamps = [...members.flatMap((member) => [member.startedMs, member.endedMs]), ...messages.map((message) => message.tsMs)].filter(
            (value): value is number => value !== null
          );
          if (stamps.length === 0) {
            skip(context.stats, 'no start time');
            continue;
          }
          const started = Math.min(...stamps);
          const ended = Math.max(...stamps);
          if (context.now - ended < ACTIVE_MS) {
            skip(context.stats, 'still running');
            continue;
          }
          if (context.since !== undefined && ended < context.since) {
            skip(context.stats, 'before --since');
            continue;
          }
          const cwds = [...new Set(members.map((member) => member.cwd).filter((value): value is string => value !== undefined))];
          if (onlyTemporary(context, cwds)) {
            skip(context.stats, 'temporary folder');
            continue;
          }
          if (!steps.some((step) => step.kind === 'prompt')) {
            skip(context.stats, 'no prompt');
            continue;
          }
          fillTimes(steps, started, ended);
          const root = byId.get(rootId);
          const model = [...members].reverse().find((member) => member.model)?.model;
          yield {
            source: 'hermes',
            target: 'hermes',
            surface: 'cli',
            nativeId: rootId,
            title: root?.title ?? members.find((member) => member.title)?.title ?? titleOf(steps),
            paths: cwds.map(toPosix),
            ...(model ? { model } : {}),
            startedMs: started,
            endedMs: Math.max(ended, lastTs(steps, started)),
            steps,
          };
        } catch (error) {
          context.stats.errors.push(`${label}/${rootId}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    } catch (error) {
      context.stats.errors.push(`${label}: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      try {
        db?.close();
      } catch {
        // Already closed.
      }
      if (copy) context.temp.discard(copy);
    }
  }
}
