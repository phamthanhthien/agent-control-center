import { rmSync } from 'node:fs';
import path from 'node:path';
import { replacePrivateBlocks, trimTrailingSlashes, type ContentEdit, type ContentRecord } from '@acc/core';
import { capText, firstShell, isSensitivePath, redactJson, redactText } from '@acc/hooks-runtime';
import type { AccDatabase } from '../client.js';
import { CONTENT_DIR, contentStateOf, storeSessionContent, toStored, type ContentItem } from '../sessions/content.js';
import { ulid } from '../ids.js';
import { insertUsageRows, replaceUsageRows, usageRowsFor } from '../sessions/usage.js';
import { exitCodeOf } from '../memory/extract/slice.js';
import { mapWorkspace } from '../sessions/ingest.js';
import { hasUsage, type ImportedSession, type Step, type TokenUsage } from './common.js';

/*
 * Store one imported conversation: a row in agent_sessions (source = 'import'), the events the dashboard and the extractor
 * read (turn.start, turn.stop, agent.reply, tool.call, shell.exec, file.edit, mcp.call, tool.failed, session.start/end), the
 * per-file edit counts, and the content records in the same gzip store the hooks use.
 *
 * PRIVACY: the same rules as the hooks. Every text goes through redactText and capText, secrets in tool inputs through
 * redactJson, `.env` and key files keep only their path, and a `<private>` block is cut out before anything is stored.
 */

/** Sessions that map to no registered workspace keep this id and their folder in `origin_path`. */
export const UNASSIGNED_WORKSPACE = 'unassigned';

const OUTPUT_CAP = 24_000;

export interface WriteContext {
  db: AccDatabase;
  accHome: string;
  machineId: string;
  memberId?: string;
  workspaces: { id: string; path: string }[];
  /** Epoch ms of the import run. */
  now: number;
}

export interface WriteResult {
  id: string;
  workspaceId: string;
  assigned: boolean;
  turns: number;
  events: number;
  records: number;
}

function clean(text: string, cap?: number): string {
  return capText(redactText(replacePrivateBlocks(text, '[private block removed]')), cap);
}

function norm(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, '');
}

const SHELL = new Set([
  'shell',
  'bash',
  'executebash',
  'runterminalcmd',
  'runterminalcommandv2',
  'runterminalcommand',
  'terminal',
  'executepowershell',
  'powershell',
]);
const CREATE = new Set(['fswrite', 'write', 'writefile', 'createfile', 'newfile']);
const EDIT = new Set(['strreplace', 'searchreplace', 'editfile', 'editfilev2', 'applypatch', 'fsappend', 'edit', 'multiedit', 'notebookedit', 'patch']);
const DELETE = new Set(['deletefile', 'delete']);
const READ = new Set(['read', 'readfile', 'readfilev2', 'readfiles', 'readcode', 'readlints', 'getdiagnostics', 'listdirectory', 'listdir']);
const SEARCH = new Set([
  'grep',
  'glob',
  'grepsearch',
  'filesearch',
  'search',
  'codebasesearch',
  'ripgreprawsearch',
  'globfilesearch',
  'semanticsearchfull',
  'codegraphexplore',
  'searchfiles',
  'sessionsearch',
]);
const WEB = new Set(['websearch', 'webfetch', 'remotewebsearch', 'webextract']);
const TASK = new Set([
  'todowrite',
  'todolist',
  'tasklist',
  'taskupdate',
  'taskstatus',
  'subagent',
  'invokesubagent',
  'updatecurrentstep',
  'createplan',
  'todo',
  'delegatetask',
]);

type Kind = 'shell' | 'create' | 'edit' | 'delete' | 'mcp' | 'tool';

interface Classified {
  kind: Kind;
  category: string;
  /** For `mcp`: the server and tool name. */
  mcp?: { server: string; tool: string };
}

function field(input: unknown, ...names: string[]): string | undefined {
  if (typeof input !== 'object' || input === null) return undefined;
  const record = input as Record<string, unknown>;
  for (const name of names) if (typeof record[name] === 'string' && record[name]) return record[name] as string;
  return undefined;
}

/** `mcp-<server>-<tool>` or `mcp_<server>__<tool>`: the server has no `-` or `_`, the tool is the rest. Linear. */
function splitMcpDashName(name: string): { server: string; tool: string } | null {
  const isSep = (c: string | undefined) => c === '-' || c === '_';
  if (name.slice(0, 3).toLowerCase() !== 'mcp' || !isSep(name[3])) return null;
  let i = 3;
  while (isSep(name[i])) i += 1;
  const serverStart = i;
  while (i < name.length && !isSep(name[i])) i += 1;
  if (i === serverStart || !isSep(name[i])) return null;
  const server = name.slice(serverStart, i);
  const sepStart = i;
  while (isSep(name[i])) i += 1;
  // The tool needs one character. When the name ends in separators, the last one belongs to the tool.
  const toolStart = i < name.length ? i : i - 1 > sepStart ? i - 1 : -1;
  if (toolStart < 0) return null;
  return { server, tool: name.slice(toolStart) };
}

export function classifyTool(name: string, input: unknown): Classified {
  const key = norm(name);
  const at = /^@([^/]+)\/(.+)$/.exec(name);
  if (at) return { kind: 'mcp', category: 'mcp', mcp: { server: at[1]!, tool: at[2]! } };
  const dash = splitMcpDashName(name);
  if (dash) return { kind: 'mcp', category: 'mcp', mcp: dash };
  if (key === 'calldynamictool') {
    const tool = field(input, 'toolName') ?? 'unknown';
    return { kind: 'mcp', category: 'mcp', mcp: { server: field(input, 'namespace') ?? 'dynamic', tool } };
  }
  if (key === 'toolcall') {
    const id = field(input, 'tool_id');
    const [server, tool] = id?.split('::') ?? [];
    if (server && tool) return { kind: 'mcp', category: 'mcp', mcp: { server, tool } };
  }
  if (SHELL.has(key)) return { kind: 'shell', category: 'shell' };
  if (CREATE.has(key)) return { kind: 'create', category: 'write' };
  if (EDIT.has(key)) return { kind: 'edit', category: 'write' };
  if (DELETE.has(key)) return { kind: 'delete', category: 'write' };
  if (READ.has(key)) return { kind: 'tool', category: 'read' };
  if (SEARCH.has(key)) return { kind: 'tool', category: 'search' };
  if (WEB.has(key)) return { kind: 'tool', category: 'web' };
  if (TASK.has(key)) return { kind: 'tool', category: 'task' };
  return { kind: 'tool', category: 'other' };
}

/**
 * Cursor wraps a shell result as JSON `{ output, exitCode, rejected }`. Store it the way the other agents print it
 * (`exit status: N` first, then the text) so the extractor reads the pass or fail and the first error line the same way.
 */
export function unwrapShellOutput(output: string | undefined): string | undefined {
  if (output === undefined || !output.startsWith('{')) return output;
  let value: unknown;
  try {
    value = JSON.parse(output);
  } catch {
    return output;
  }
  if (typeof value !== 'object' || value === null) return output;
  const record = value as Record<string, unknown>;
  const code = typeof record.exitCode === 'number' ? record.exitCode : typeof record.exit_code === 'number' ? record.exit_code : undefined;
  const text = typeof record.output === 'string' ? record.output : typeof record.stdout === 'string' ? record.stdout : undefined;
  if (code === undefined && text === undefined) return output;
  return `${code === undefined ? '' : `exit status: ${code}\n`}${text ?? ''}`;
}

function countLines(text: string | undefined): number {
  return text ? text.split('\n').length - (text.endsWith('\n') ? 1 : 0) : 0;
}

/** The edit a write tool made, in the shape the content store keeps. */
function editOf(kind: Kind, input: unknown, file: string): ContentEdit {
  const op: ContentEdit['op'] = kind === 'create' ? 'create' : kind === 'delete' ? 'delete' : 'edit';
  if (isSensitivePath(file)) return { path: file, op, redacted: true };
  const edit: ContentEdit = { path: file, op };
  const old = field(input, 'oldStr', 'old_string', 'oldString');
  const next = field(input, 'newStr', 'new_string', 'newString', 'contents', 'text', 'content', 'code_edit');
  const patch = field(input, 'patch');
  if (old !== undefined) edit.old = clean(old);
  if (next !== undefined) edit.new = clean(next);
  if (patch !== undefined) edit.patch = clean(patch);
  return edit;
}

function relative(file: string, roots: string[]): string {
  const posix = file.replace(/\\/g, '/');
  for (const root of roots) {
    const base = trimTrailingSlashes(root.replace(/\\/g, '/'));
    if (base && (posix === base || posix.startsWith(`${base}/`))) return posix.slice(base.length).replace(/^\//, '') || posix;
  }
  return posix.startsWith('/') || /^[A-Za-z]:\//.test(posix) ? `<outside>/${path.posix.basename(posix)}` : posix;
}

interface Pending {
  ts: number;
  type: string;
  tool?: string;
  category?: string;
  path?: string;
  ok?: boolean;
  meta?: Record<string, unknown>;
  /** Content record for this event, linked after the event gets its id. */
  content?: Omit<ContentRecord, 'v' | 'target' | 'surface' | 'native' | 'sessionKey' | 'ts' | 'cid'>;
  edit?: { path: string; added: number; removed: number };
}

/** The usage of one API message, as it is kept on the event that came first from it. */
function usageMeta(usage: TokenUsage | undefined): { usage?: TokenUsage } {
  return hasUsage(usage) ? { usage } : {};
}

/** Build the events (and the content next to them) of one conversation. Pure. */
export function buildEvents(session: ImportedSession, roots: string[]): { pending: Pending[]; turns: number } {
  const pending: Pending[] = [];
  let turns = 0;
  let openTurn = false;
  let lastTs = session.startedMs;
  const close = (): void => {
    if (openTurn) pending.push({ ts: lastTs, type: 'turn.stop', meta: { turn: `t${turns}` } });
    openTurn = false;
  };
  pending.push({ ts: session.startedMs, type: 'session.start' });
  for (const step of session.steps) {
    const ts = step.ts ?? lastTs;
    lastTs = Math.max(lastTs, ts);
    if (step.kind === 'prompt') {
      close();
      turns += 1;
      openTurn = true;
      pending.push({ ts, type: 'turn.start', meta: { turn: `t${turns}` }, content: { kind: 'prompt', text: clean(step.text) } });
    } else if (step.kind === 'reply') {
      pending.push({ ts, type: 'agent.reply', meta: { turn: `t${turns}`, ...usageMeta(step.usage) }, content: { kind: 'reply', text: clean(step.text) } });
    } else if (step.kind === 'thought') {
      pending.push({ ts, type: 'agent.thought', meta: { turn: `t${turns}` }, content: { kind: 'thought', text: clean(step.text) } });
    } else {
      const events = toolEvents(step, ts, roots, turns);
      const first = events[0];
      if (first && hasUsage(step.usage)) first.meta = { ...first.meta, ...usageMeta(step.usage) };
      pending.push(...events);
    }
  }
  close();
  pending.push({ ts: Math.max(session.endedMs, lastTs), type: 'session.end', meta: { end: { reason: 'imported' } } });
  return { pending, turns };
}

function toolEvents(step: Extract<Step, { kind: 'tool' }>, ts: number, roots: string[], turn: number): Pending[] {
  const meta = { turn: `t${turn}`, useId: step.id };
  const classified = classifyTool(step.name, step.input);
  const raw = classified.kind === 'shell' ? unwrapShellOutput(step.output) : step.output;
  const output = raw === undefined ? undefined : clean(raw, OUTPUT_CAP);
  const json = step.input === undefined ? undefined : typeof step.input === 'string' ? step.input : redactJson(step.input);
  const input = json === undefined ? undefined : clean(json);
  const out: Pending[] = [];
  let ok = step.ok;

  if (classified.kind === 'mcp' && classified.mcp) {
    out.push({
      ts,
      type: 'mcp.call',
      tool: classified.mcp.tool,
      category: 'mcp',
      ok,
      meta: { ...meta, server: classified.mcp.server, rawTool: step.name },
      content: { kind: 'tool', tool: step.name, useId: step.id, input, output, ok },
    });
  } else {
    const call: Pending = { ts, type: 'tool.call', tool: step.name, category: classified.category, ok, meta };
    out.push(call);
    const command = classified.kind === 'shell' ? field(step.input, 'command', 'cmd') : undefined;
    const file =
      classified.kind === 'create' || classified.kind === 'edit' || classified.kind === 'delete'
        ? field(step.input, 'path', 'file_path', 'target_file', 'targetFile', 'relativeWorkspacePath', 'filePath')
        : undefined;
    if (command) {
      // A shell tool says whether it passed in its output (`exit status: 1`); that beats the tool's own status.
      const code = exitCodeOf(output);
      if (code !== null) ok = code === 0;
      call.ok = ok;
      const parsed = firstShell(command, 'program+sub');
      out.push({
        ts,
        type: 'shell.exec',
        tool: step.name,
        category: 'shell',
        ok,
        meta: { ...meta, program: parsed?.program ?? 'unknown', ...(parsed?.sub ? { sub: parsed.sub } : {}) },
        content: { kind: 'shell', tool: step.name, useId: step.id, input, output, ok, command: clean(command) },
      });
    } else if (file) {
      const edit = editOf(classified.kind, step.input, file);
      const added = classified.kind === 'delete' ? 0 : countLines(edit.new);
      const removed = classified.kind === 'delete' ? 0 : countLines(edit.old);
      const rel = relative(file, roots);
      out.push({
        ts,
        type: 'file.edit',
        tool: step.name,
        category: 'write',
        path: rel,
        ok,
        meta: { ...meta, op: edit.op, added, removed },
        content: { kind: 'edit', tool: step.name, useId: step.id, edits: [edit], ok },
        edit: { path: rel, added, removed },
      });
    } else call.content = { kind: 'tool', tool: step.name, useId: step.id, input, output, ok };
  }
  if (ok === false) out.push({ ts, type: 'tool.failed', tool: step.name, category: classified.category, ok: false, meta: { ...meta, failure: 'error' } });
  return out;
}

/** The usage kept on events, with the turn each event belongs to (`meta.turn` is `t<number>`). */
function turnUsage(pending: Pending[]): { turn: number; ts: string; usage: TokenUsage }[] {
  const out: { turn: number; ts: string; usage: TokenUsage }[] = [];
  for (const item of pending) {
    const usage = item.meta?.usage as TokenUsage | undefined;
    if (!hasUsage(usage)) continue;
    const turn = Number(String(item.meta?.turn ?? '').replace(/^t/, ''));
    out.push({ turn: Number.isFinite(turn) ? turn : 0, ts: new Date(item.ts).toISOString(), usage });
  }
  return out;
}

/** Write one conversation. Throws on a database error; nothing is left half written. */
export function writeImportedSession(context: WriteContext, session: ImportedSession): WriteResult {
  const { db } = context;
  const sqlite = db.$sqlite;
  let mapped: { workspace: { id: string; path: string }; offset: string } | null = null;
  for (const folder of session.paths) {
    mapped = mapWorkspace(folder, context.workspaces);
    if (mapped) break;
  }
  const workspaceId = mapped?.workspace.id ?? UNASSIGNED_WORKSPACE;
  const roots = mapped ? [mapped.workspace.path] : session.paths;
  const contentOn = mapped ? contentStateOf(db, mapped.workspace.id) === 'on' : true;
  const { pending, turns } = buildEvents(session, roots);

  const id = ulid(session.startedMs);
  const startedAt = new Date(session.startedMs).toISOString();
  const lastAt = new Date(Math.max(session.endedMs, ...pending.map((item) => item.ts))).toISOString();
  const counts = { toolCalls: 0, toolFailures: 0, fileEdits: 0, mcpCalls: 0 };
  const insertEvent = sqlite.prepare(
    'INSERT INTO agent_events (id, session_id, seq, ts, type, native, tool, category, path, ok, duration_ms, meta_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)'
  );
  const upsertFile = sqlite.prepare(
    `INSERT INTO agent_session_files (session_id, path, edits, added, removed, managed, locked, first_at, last_at) VALUES (?, ?, 1, ?, ?, 0, 0, ?, ?)
     ON CONFLICT (session_id, path) DO UPDATE SET edits = edits + 1, added = COALESCE(added, 0) + COALESCE(excluded.added, 0),
       removed = COALESCE(removed, 0) + COALESCE(excluded.removed, 0), first_at = MIN(first_at, excluded.first_at), last_at = MAX(last_at, excluded.last_at)`
  );
  const items: ContentItem[] = [];
  let seq = 0;
  let wroteContent = false;
  sqlite.exec('BEGIN IMMEDIATE');
  try {
    sqlite
      .prepare(
        `INSERT INTO agent_sessions (id, target_id, native_id, inferred, surface, workspace_id, machine_id, member_id, mode, model, started_at, last_event_at, ended_at, end_reason, status,
           source, origin_path, title, imported_at, parent_native_id, subagent_label, tokens_input, tokens_output, tokens_cache_read, tokens_cache_write, tokens_reasoning,
           usage_checked_at) VALUES (?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'imported', 'ended', 'import', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        session.target,
        session.nativeId,
        session.surface,
        workspaceId,
        context.machineId,
        context.memberId ?? 'me',
        session.mode ?? null,
        session.model ?? null,
        startedAt,
        lastAt,
        lastAt,
        session.paths[0] ?? null,
        session.title ? clean(session.title, 300) : null,
        new Date(context.now).toISOString(),
        session.parentNativeId ?? null,
        session.subagentLabel ? clean(session.subagentLabel, 120) : null,
        session.usage?.input ?? null,
        session.usage?.output ?? null,
        session.usage?.cacheRead ?? null,
        session.usage?.cacheWrite ?? null,
        session.usage?.reasoning ?? null,
        new Date(context.now).toISOString()
      );
    for (const item of pending) {
      seq += 1;
      const eventId = ulid(item.ts);
      insertEvent.run(
        eventId,
        id,
        seq,
        new Date(item.ts).toISOString(),
        item.type,
        'import',
        item.tool ?? null,
        item.category ?? null,
        item.path ?? null,
        item.ok === undefined ? null : item.ok ? 1 : 0,
        item.meta && Object.keys(item.meta).length > 0 ? JSON.stringify(item.meta) : null
      );
      if (item.type === 'tool.call') counts.toolCalls += 1;
      else if (item.type === 'tool.failed') counts.toolFailures += 1;
      else if (item.type === 'file.edit') counts.fileEdits += 1;
      else if (item.type === 'mcp.call') counts.mcpCalls += 1;
      if (item.edit) upsertFile.run(id, item.edit.path, item.edit.added, item.edit.removed, new Date(item.ts).toISOString(), new Date(item.ts).toISOString());
      if (item.content && contentOn) {
        const cid = `imp-${seq}`;
        const record: ContentRecord = {
          v: 1,
          cid,
          ts: item.ts,
          target: session.target,
          surface: session.surface,
          native: 'import',
          sessionKey: session.nativeId,
          ...item.content,
        };
        items.push({ id: `${id}:${cid}`, record, stored: toStored(record, eventId) });
      }
    }
    if (items.length > 0) {
      storeSessionContent(db, context.accHome, { id, started: startedAt }, items);
      wroteContent = true;
    }
    sqlite
      .prepare('UPDATE agent_sessions SET turns = ?, tool_calls = ?, tool_failures = ?, file_edits = ?, mcp_calls = ? WHERE id = ?')
      .run(turns, counts.toolCalls, counts.toolFailures, counts.fileEdits, counts.mcpCalls, id);
    insertUsageRows(
      sqlite,
      usageRowsFor({ sessionId: id, agentId: session.target, model: session.model ?? null, at: lastAt, turns: turnUsage(pending), total: session.usage })
    );
    sqlite.exec('COMMIT');
  } catch (error) {
    sqlite.exec('ROLLBACK');
    if (wroteContent) rmSync(path.join(context.accHome, CONTENT_DIR, startedAt.slice(0, 7), id), { recursive: true, force: true });
    throw error;
  }
  return { id, workspaceId, assigned: Boolean(mapped), turns, events: pending.length, records: items.length };
}

/**
 * A session imported before usage was read: store its totals and sub-agent link, nothing else. Returns false when no
 * stored import matches. Sets `usage_checked_at` even when the source has no usage, so the file is not read again.
 */
export function applyImportedUsage(context: WriteContext, session: ImportedSession): boolean {
  const usage = session.usage;
  const result = context.db.$sqlite
    .prepare(
      `UPDATE agent_sessions SET tokens_input = ?, tokens_output = ?, tokens_cache_read = ?, tokens_cache_write = ?, tokens_reasoning = ?,
         parent_native_id = COALESCE(?, parent_native_id), subagent_label = COALESCE(?, subagent_label), usage_checked_at = ?
       WHERE target_id = ? AND machine_id = ? AND native_id = ? AND source = 'import'`
    )
    .run(
      usage?.input ?? null,
      usage?.output ?? null,
      usage?.cacheRead ?? null,
      usage?.cacheWrite ?? null,
      usage?.reasoning ?? null,
      session.parentNativeId ?? null,
      session.subagentLabel ? clean(session.subagentLabel, 120) : null,
      new Date(context.now).toISOString(),
      session.target,
      context.machineId,
      session.nativeId
    );
  if (Number(result.changes) === 0) return false;
  // The conversation is not read again, so only a session-level row can be written; it replaces an earlier backfill row.
  const stored = context.db.$sqlite
    .prepare(
      "SELECT id, model, last_event_at AS lastEventAt FROM agent_sessions WHERE target_id = ? AND machine_id = ? AND native_id = ? AND source = 'import'"
    )
    .get(session.target, context.machineId, session.nativeId) as { id: string; model: string | null; lastEventAt: string } | undefined;
  if (stored) {
    replaceUsageRows(
      context.db.$sqlite,
      stored.id,
      usageRowsFor({ sessionId: stored.id, agentId: session.target, model: stored.model, at: stored.lastEventAt, turns: [], total: session.usage })
    );
  }
  return true;
}
