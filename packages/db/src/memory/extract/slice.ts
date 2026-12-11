import type { StoredContent } from '@acc/core';
import type { AccDatabase } from '../../client.js';
import { contentStateOf, readSessionContent } from '../../sessions/content.js';

/*
 * The part of a session an extraction run looks at: the events after the cursor of the last
 * run, joined with the stored content records of those events when the repo keeps content.
 * PRIVACY: everything here is read from this machine and handed on only after redaction (see llm.ts).
 */

export interface SessionInfo {
  id: string;
  targetId: string;
  surface: string;
  workspaceId: string;
  startedAt: string;
  lastEventAt: string;
  endedAt: string | null;
  status: string;
  turns: number;
}

export interface SliceEvent {
  id: string;
  seq: number;
  ts: number;
  type: string;
  tool: string | null;
  path: string | null;
  ok: boolean | null;
  meta: Record<string, unknown>;
  /** 1-based number of the turn this event belongs to (turn.start events counted so far). */
  turn: number;
}

/** One step of the session in the shape the rules and the excerpt need. */
export type Action =
  | { kind: 'prompt'; ts: number; turn: number; eventId: string | null; text: string }
  | { kind: 'reply'; ts: number; turn: number; eventId: string | null; text: string }
  | {
      kind: 'shell';
      ts: number;
      turn: number;
      eventId: string | null;
      /** Normalised command (or `program sub` when only metadata is kept). */
      key: string;
      display: string;
      /** null when nothing says whether it passed. */
      ok: boolean | null;
      /** First useful error line, when the repo keeps content. */
      error?: string;
      /** The command was stopped (Ctrl-C, kill, timeout), so its failure says nothing about the code. */
      interrupted?: boolean;
    }
  | { kind: 'edit'; ts: number; turn: number; eventId: string | null; path: string };

export interface SessionSlice {
  session: SessionInfo;
  /** `off` when the repo keeps no session content: only metadata is read. */
  content: 'on' | 'off';
  actions: Action[];
  /** Id of the last event in the slice. The next run starts after it. */
  lastEventId: string | null;
  firstEventAt: number | null;
  lastEventAtMs: number | null;
  eventCount: number;
}

const SESSION_COLUMNS =
  'id, target_id AS targetId, surface, workspace_id AS workspaceId, started_at AS startedAt, last_event_at AS lastEventAt, ended_at AS endedAt, status, turns';

export function getSessionInfo(db: AccDatabase, sessionId: string): SessionInfo | null {
  const row = db.$sqlite.prepare(`SELECT ${SESSION_COLUMNS} FROM agent_sessions WHERE id = ?`).get(sessionId) as unknown as SessionInfo | undefined;
  return row ?? null;
}

/** `last_event_id` of the last successful run of `method` for the session, or null. */
export function extractCursor(db: AccDatabase, sessionId: string, method: 'rule' | 'llm'): string | null {
  const row = db.$sqlite
    .prepare(
      "SELECT last_event_id AS id FROM memory_extract_runs WHERE session_id = ? AND method = ? AND status = 'ok' AND last_event_id IS NOT NULL ORDER BY id DESC LIMIT 1"
    )
    .get(sessionId, method) as { id: string } | undefined;
  return row?.id ?? null;
}

function parseMeta(json: string | null): Record<string, unknown> {
  if (!json) return {};
  try {
    const value = JSON.parse(json) as unknown;
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Remove each ` 2>&1` together with the whitespace before it. A single scan; `/\s+2>&1/g` is quadratic on long blanks. */
function dropStderrRedirects(text: string): string {
  const needle = '2>&1';
  let out = '';
  let at = 0;
  for (;;) {
    const hit = text.indexOf(needle, at);
    if (hit < 0) break;
    let start = hit;
    while (start > at && /\s/.test(text[start - 1]!)) start -= 1;
    if (start === hit) {
      // No whitespace in front: not a match of the old pattern, keep the text.
      out += text.slice(at, hit + needle.length);
    } else {
      out += text.slice(at, start);
    }
    at = hit + needle.length;
  }
  return out + text.slice(at);
}

/** Command as compared between runs: no `cd x &&` prefix, no trailing pipes or redirects, one space between words. */
export function normalizeCommand(command: string): string {
  let text = command.replace(/\r/g, '').trim();
  text = text.replace(/^(?:cd\s+(?:"[^"]*"|'[^']*'|\S+)\s*(?:&&|;)\s*)+/, '');
  text = dropStderrRedirects(text);
  const pipe = text.lastIndexOf('|');
  if (pipe >= 0 && /^\s*(?:tail|head|tee|grep|cat)\b[^;&]*$/.test(text.slice(pipe + 1))) text = text.slice(0, pipe).trimEnd();
  return text.replace(/\s+/g, ' ').trim();
}

const EXIT_STATUS = /^\s*exit status:\s*(-?\d+)/i;
const EXIT_ANYWHERE = /\bexit(?:ed with)?\s*(?:code|status)\s*(?:[:=]\s*)?(-?\d+)\b/i;

/** Exit code printed in a tool output (`exit status: 1` from Kiro, `exit code 2` from others), or null. */
export function exitCodeOf(output: string | undefined): number | null {
  if (!output) return null;
  const head = EXIT_STATUS.exec(output) ?? EXIT_ANYWHERE.exec(output.slice(-400));
  return head ? Number(head[1]) : null;
}

const INTERRUPTED = /\b(interrupted|killed|SIGINT|SIGTERM|SIGKILL|aborted|cancell?ed|timed out|timeout)\b/i;
const INTERRUPT_CODES = new Set([130, 137, 143]);

/** Whether a command run was stopped from outside: an exit code from a signal, or output that says so. */
export function wasInterrupted(output: string | undefined, code: number | null): boolean {
  if (code !== null && INTERRUPT_CODES.has(code)) return true;
  return output ? INTERRUPTED.test(output.slice(-600)) : false;
}

const ERROR_LINE = /\b(error|failed|failure|cannot|can't|not found|unable|exception|TS\d{3,5}|ERR!|FAIL)\b/i;
/** A line that names the actual error beats one that only says a test file failed. */
const SPECIFIC_ERROR = /\b(?:\w+Error|error TS\d+|TS\d{3,5}|ERR!|cannot find|cannot read|not found|exception)\b/i;
const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');

/** First line of an output that looks like the reason for a failure. Empty when there is none. */
export function firstErrorLine(output: string | undefined): string {
  if (!output) return '';
  const lines = output
    .replace(EXIT_STATUS, '')
    .split('\n')
    .map((line) => line.replace(ANSI, '').trim())
    .filter(Boolean);
  const hit = lines.find((line) => SPECIFIC_ERROR.test(line)) ?? lines.find((line) => ERROR_LINE.test(line)) ?? lines[0] ?? '';
  return hit.length > 140 ? `${hit.slice(0, 139)}…` : hit;
}

function commandOfTool(record: StoredContent): string | null {
  if (record.command) return record.command;
  if (!record.input) return null;
  try {
    const parsed = JSON.parse(record.input) as { command?: unknown; cmd?: unknown };
    const value = parsed.command ?? parsed.cmd;
    return typeof value === 'string' ? value : null;
  } catch {
    return null;
  }
}

const SHELL_TOOLS = /^(shell|bash|execute_?bash|run_?terminal_?cmd|terminal|exec_command)$/i;

export interface LoadOptions {
  accHome: string;
  /** Start after this event. */
  afterEventId?: string | null;
}

function turnAt(events: SliceEvent[], ts: number): number {
  let turn = 1;
  for (const event of events) {
    if (event.ts > ts) break;
    turn = event.turn;
  }
  return turn;
}

/**
 * Events after the cursor, turned into prompts, replies, shell runs (with pass or fail where it is known) and file edits.
 * A repo with content off yields metadata only: no prompts, no output, `program sub` for commands.
 */
export function loadSlice(db: AccDatabase, sessionId: string, options: LoadOptions): SessionSlice | null {
  const session = getSessionInfo(db, sessionId);
  if (!session) return null;
  const sqlite = db.$sqlite;
  const content = contentStateOf(db, session.workspaceId);
  const events = (
    sqlite.prepare('SELECT id, seq, ts, type, tool, path, ok, meta_json AS meta FROM agent_events WHERE session_id = ? ORDER BY seq').all(sessionId) as {
      id: string;
      seq: number;
      ts: string;
      type: string;
      tool: string | null;
      path: string | null;
      ok: number | null;
      meta: string | null;
    }[]
  ).map((row): SliceEvent => ({
    id: row.id,
    seq: row.seq,
    ts: Date.parse(row.ts),
    type: row.type,
    tool: row.tool,
    path: row.path,
    ok: row.ok === null ? null : row.ok === 1,
    meta: parseMeta(row.meta),
    turn: 0,
  }));
  let turn = 0;
  for (const event of events) {
    if (event.type === 'turn.start') turn += 1;
    event.turn = Math.max(turn, 1);
  }
  const cursor = options.afterEventId ? events.find((event) => event.id === options.afterEventId) : undefined;
  const fresh = cursor ? events.filter((event) => event.seq > cursor.seq) : events;
  const last = fresh[fresh.length - 1];
  const byEvent = new Map<string, SliceEvent>(fresh.map((event) => [event.id, event]));
  const cutoffMs = cursor ? cursor.ts : -1;

  const actions: Action[] = [];
  const claimed = new Set<string>();
  const byCid = new Map<string, SliceEvent>();
  for (const event of events) if (typeof event.meta.cid === 'string') byCid.set(event.meta.cid, event);
  if (content === 'on') {
    for (const record of readSessionContent(db, options.accHome, sessionId)) {
      const cid = record.id.slice(record.id.indexOf(':') + 1);
      const owner = byCid.get(cid);
      const event = record.eid ? byEvent.get(record.eid) : owner && byEvent.has(owner.id) ? owner : undefined;
      if ((record.eid || owner) && !event) continue;
      if (!event && record.ts <= cutoffMs) continue;
      const turnNo = event?.turn ?? turnAt(events, record.ts);
      const base = { ts: record.ts, turn: turnNo, eventId: event?.id ?? null };
      if (record.kind === 'prompt' && record.text) actions.push({ kind: 'prompt', ...base, text: record.text });
      else if (record.kind === 'reply' && record.text) actions.push({ kind: 'reply', ...base, text: record.text });
      else if (record.kind === 'shell' || (record.kind === 'tool' && record.tool && SHELL_TOOLS.test(record.tool))) {
        const command = commandOfTool(record);
        if (!command) continue;
        const code = exitCodeOf(record.output);
        const ok = record.ok ?? (code === null ? (event?.ok ?? null) : code === 0);
        const key = normalizeCommand(command);
        if (event) claimed.add(event.id);
        if (owner) claimed.add(owner.id);
        actions.push({
          kind: 'shell',
          ...base,
          key,
          display: key,
          ok,
          error: ok === false ? firstErrorLine(record.output) : undefined,
          interrupted: ok === false && wasInterrupted(record.output, code) ? true : undefined,
        });
      }
    }
  }
  for (const event of fresh) {
    if (event.type === 'shell.exec' && !claimed.has(event.id)) {
      const program = typeof event.meta.program === 'string' ? event.meta.program : '';
      if (!program) continue;
      const sub = typeof event.meta.sub === 'string' ? event.meta.sub : '';
      const key = sub ? `${program} ${sub}` : program;
      actions.push({ kind: 'shell', ts: event.ts, turn: event.turn, eventId: event.id, key, display: key, ok: event.ok });
    } else if (event.type === 'file.edit' && event.path) {
      actions.push({ kind: 'edit', ts: event.ts, turn: event.turn, eventId: event.id, path: event.path });
    }
  }
  actions.sort((a, b) => a.ts - b.ts);
  return {
    session,
    content,
    actions,
    lastEventId: last?.id ?? null,
    firstEventAt: fresh[0]?.ts ?? null,
    lastEventAtMs: last?.ts ?? null,
    eventCount: fresh.length,
  };
}

const ACTIVE_WINDOW_MS = 12 * 3_600_000;

/**
 * The session an agent's `memory_save` came from: the most recent session of that tool in the repo that has not ended and
 * had events in the last 12 hours. The MCP server does not know the session id, so this is the best match (spec §8.7).
 */
export function latestActiveSession(
  db: AccDatabase,
  workspaceId: string,
  tool: string | null | undefined,
  now: number = Date.now()
): { sessionId: string; turn: number; eventId: string | null } | null {
  if (!tool) return null;
  const since = new Date(now - ACTIVE_WINDOW_MS).toISOString();
  const row = db.$sqlite
    .prepare(
      `SELECT id, turns FROM agent_sessions WHERE workspace_id = ? AND target_id = ? AND ended_at IS NULL AND status IN ('running', 'idle') AND last_event_at >= ?
        ORDER BY last_event_at DESC LIMIT 1`
    )
    .get(workspaceId, tool, since) as { id: string; turns: number } | undefined;
  if (!row) return null;
  const last = db.$sqlite.prepare('SELECT id FROM agent_events WHERE session_id = ? ORDER BY seq DESC LIMIT 1').get(row.id) as { id: string } | undefined;
  return { sessionId: row.id, turn: Math.max(row.turns, 1), eventId: last?.id ?? null };
}
