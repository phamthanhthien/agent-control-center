import type { AccDatabase } from '../client.js';
import { ulid } from '../ids.js';
import { readSessionContent } from './content.js';

/*
 * Nested sessions. A child session is a row of agent_sessions with `kind = 'child'`, `parent_session_id` and `depth`. An agent asks
 * for one through the ACC MCP server (`start_session`), which runs in the agent's own process. The dashboard process owns the agent
 * processes, so the MCP server leaves a row in `session_requests` and the dashboard answers it (`ChildBroker` in @acc/acp). This
 * file is the part both sides share: the limits, the request rows, and the reads that turn a child into a result.
 */

/** Longest chain of parents: a main session starts a child (depth 1), which may start one more (depth 2), and that one starts none. */
export const MAX_CHILD_DEPTH = 2;
/** Live children one session may have at once. */
export const MAX_LIVE_CHILDREN = 3;
/** Live agent processes in the dashboard, all sessions together, unless the setting says otherwise. */
export const DEFAULT_MAX_HOSTS = 6;
/** A child result is cut to this many bytes (UTF-8). */
export const RESULT_MAX_BYTES = 4096;
/** The broker must have beaten within this many ms for the MCP server to treat the dashboard as present. */
export const BROKER_FRESH_MS = 5000;

const ACP = 'acp';

export type ChildStatus = 'queued' | 'working' | 'waiting_permission' | 'idle' | 'ended' | 'failed';

export interface ChildItem {
  id: string;
  parentId: string;
  agent: string;
  workspaceId: string;
  title: string | null;
  depth: number;
  /** The folder it works in. */
  cwd: string | null;
  /** Set when the child works in its own git worktree. */
  worktreePath: string | null;
  branch: string | null;
  baseRef: string | null;
  worktreeState: string | null;
  readonly: boolean;
  /** `true` while its agent process runs (the row is not ended). */
  live: boolean;
  status: ChildStatus;
  startedAt: string;
  lastEventAt: string;
}

interface ChildRow {
  id: string;
  parentId: string;
  agent: string;
  workspaceId: string;
  title: string | null;
  depth: number;
  cwd: string | null;
  worktreePath: string | null;
  branch: string | null;
  baseRef: string | null;
  worktreeState: string | null;
  endedAt: string | null;
  endReason: string | null;
  startedAt: string;
  lastEventAt: string;
  lastType: string | null;
  pending: number;
  turns: number;
}

const CHILD_SELECT = `SELECT s.id, s.parent_session_id AS parentId, s.target_id AS agent, s.workspace_id AS workspaceId, s.title, s.depth,
  s.origin_path AS cwd, s.worktree_path AS worktreePath, s.git_branch AS branch, s.base_ref AS baseRef, s.worktree_state AS worktreeState,
  s.ended_at AS endedAt, s.end_reason AS endReason, s.started_at AS startedAt, s.last_event_at AS lastEventAt, s.turns,
  (SELECT type FROM agent_events e WHERE e.session_id = s.id AND e.type IN ('turn.start', 'turn.stop', 'turn.error', 'session.end') ORDER BY e.seq DESC LIMIT 1) AS lastType,
  (SELECT COUNT(*) FROM acp_permissions p WHERE p.session_id = s.id AND p.status = 'pending') AS pending
  FROM agent_sessions s WHERE s.source = '${ACP}' AND s.kind = 'child'`;

function statusOf(row: ChildRow): ChildStatus {
  if (row.endedAt) return row.endReason === 'error' || row.lastType === 'turn.error' ? 'failed' : 'ended';
  if (row.pending > 0) return 'waiting_permission';
  if (row.lastType === 'turn.start') return 'working';
  if (row.lastType === 'turn.error') return 'failed';
  // No turn has started: the first prompt waits for the single writer of the folder (or has not been sent yet).
  if (row.turns === 0 && row.lastType !== 'turn.stop') return 'queued';
  return 'idle';
}

function toItem(row: ChildRow, readonly: boolean): ChildItem {
  return {
    id: row.id,
    parentId: row.parentId,
    agent: row.agent,
    workspaceId: row.workspaceId,
    title: row.title,
    depth: row.depth,
    cwd: row.cwd,
    worktreePath: row.worktreePath,
    branch: row.branch,
    baseRef: row.baseRef,
    worktreeState: row.worktreeState,
    readonly,
    live: row.endedAt === null,
    status: statusOf(row),
    startedAt: row.startedAt,
    lastEventAt: row.lastEventAt,
  };
}

/** The children that were started read-only, from the request that started them. */
export function readonlyChildIds(db: AccDatabase, ids: string[]): Set<string> {
  const out = new Set<string>();
  if (ids.length === 0) return out;
  const rows = db.$sqlite
    .prepare(
      "SELECT target_session_id AS id, payload_json AS payload FROM session_requests WHERE kind = 'start' AND target_session_id IN (SELECT value FROM json_each(?))"
    )
    .all(JSON.stringify(ids)) as { id: string; payload: string }[];
  for (const row of rows) {
    try {
      if ((JSON.parse(row.payload) as { readonly?: boolean }).readonly === true) out.add(row.id);
    } catch {
      // A payload that does not parse is treated as not read-only.
    }
  }
  return out;
}

/** The children one session started, oldest first. */
export function listChildSessions(db: AccDatabase, parentId: string): ChildItem[] {
  const rows = db.$sqlite.prepare(`${CHILD_SELECT} AND s.parent_session_id = ? ORDER BY s.started_at ASC, s.id ASC`).all(parentId) as unknown as ChildRow[];
  const readonly = readonlyChildIds(
    db,
    rows.map((row) => row.id)
  );
  return rows.map((row) => toItem(row, readonly.has(row.id)));
}

/** One child, or null when the id is not a child session. */
export function getChildSession(db: AccDatabase, id: string): ChildItem | null {
  const row = db.$sqlite.prepare(`${CHILD_SELECT} AND s.id = ?`).get(id) as unknown as ChildRow | undefined;
  if (!row) return null;
  return toItem(row, readonlyChildIds(db, [id]).has(id));
}

/** Every child under a session, deep ones included, parents before their children. */
export function listDescendants(db: AccDatabase, rootId: string): ChildItem[] {
  const out: ChildItem[] = [];
  const seen = new Set<string>([rootId]);
  let level = [rootId];
  while (level.length > 0) {
    const next: string[] = [];
    for (const id of level)
      for (const child of listChildSessions(db, id)) {
        if (seen.has(child.id)) continue;
        seen.add(child.id);
        out.push(child);
        next.push(child.id);
      }
    level = next;
  }
  return out;
}

/** Parents above a session: 0 for a main session, or one that does not exist. */
export function sessionDepth(db: AccDatabase, id: string): number {
  const row = db.$sqlite.prepare('SELECT depth FROM agent_sessions WHERE id = ?').get(id) as { depth: number } | undefined;
  return row?.depth ?? 0;
}

/** Children of a session whose agent process is still running. */
export function countLiveChildren(db: AccDatabase, parentId: string): number {
  const row = db.$sqlite
    .prepare(`SELECT COUNT(*) AS n FROM agent_sessions WHERE source = '${ACP}' AND kind = 'child' AND parent_session_id = ? AND ended_at IS NULL`)
    .get(parentId) as { n: number };
  return row.n;
}

/** The ids of every session that sits below `rootId`. */
export function descendantIds(db: AccDatabase, rootId: string): string[] {
  return listDescendants(db, rootId).map((child) => child.id);
}

/* ------------------------------------------------------------------------------------------------ the result of a child */

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: false });

/** Cut text to `max` UTF-8 bytes without splitting a character. */
export function capBytes(text: string, max: number): string {
  if (encoder.encode(text).length <= max) return text;
  const bytes = encoder.encode(text).slice(0, max);
  // A cut inside a multi-byte character leaves U+FFFD at the end: drop it.
  return decoder.decode(bytes).replace(/\uFFFD+$/, '');
}

export interface ChildFile {
  path: string;
  edits: number;
  added: number | null;
  removed: number | null;
}

export interface ChildResult {
  /** The last thing the agent said, then the Changes summary, at most `RESULT_MAX_BYTES`. */
  text: string;
  /** What the agent said last, before the cap. Empty while it has said nothing. */
  lastMessage: string;
  files: ChildFile[];
  /** True when the text was cut. */
  truncated: boolean;
}

/** The files a session edited, as ACC recorded them. */
export function childFiles(db: AccDatabase, sessionId: string): ChildFile[] {
  return db.$sqlite
    .prepare('SELECT path, edits, added, removed FROM agent_session_files WHERE session_id = ? ORDER BY path ASC')
    .all(sessionId) as unknown as ChildFile[];
}

/** One line per file, with the lines added and removed when known. */
export function changesSummary(files: ChildFile[]): string {
  if (files.length === 0) return 'Changes: none.';
  const lines = files.slice(0, 40).map((file) => {
    const delta = file.added === null && file.removed === null ? '' : ` (+${file.added ?? 0} -${file.removed ?? 0})`;
    return `- ${file.path}${delta}`;
  });
  const more = files.length > 40 ? [`- ... and ${files.length - 40} more`] : [];
  return [`Changes: ${files.length} file${files.length === 1 ? '' : 's'}.`, ...lines, ...more].join('\n');
}

/** The text of the last assistant message of a session: the replies of its last turn that said anything, joined. */
export function lastAssistantMessage(db: AccDatabase, accHome: string, sessionId: string): string {
  let current: string[] = [];
  let last = '';
  for (const record of readSessionContent(db, accHome, sessionId)) {
    if (record.kind === 'prompt') {
      if (current.length > 0) last = current.join('\n\n');
      current = [];
    } else if (record.kind === 'reply' && record.text) current.push(record.text);
  }
  return current.length > 0 ? current.join('\n\n') : last;
}

/**
 * What the parent gets back for a child: its last assistant message and a summary of the files it changed, at most
 * `RESULT_MAX_BYTES`. The summary is kept whole; the message is cut first.
 */
export function childResult(db: AccDatabase, accHome: string, sessionId: string): ChildResult {
  const lastMessage = lastAssistantMessage(db, accHome, sessionId).trim();
  const files = childFiles(db, sessionId);
  const changes = capBytes(changesSummary(files), 1200);
  const room = RESULT_MAX_BYTES - encoder.encode(changes).length - 2;
  const message = lastMessage ? capBytes(lastMessage, Math.max(room, 0)) : '(the agent has not answered yet)';
  const text = `${message}\n\n${changes}`;
  return { text: capBytes(text, RESULT_MAX_BYTES), lastMessage, files, truncated: message.length < lastMessage.length };
}

/* ------------------------------------------------------------------------------------------------ requests */

export type RequestKind = 'start' | 'send';
export type RequestStatus = 'queued' | 'handling' | 'done' | 'error' | 'cancelled';

export interface StartPayload {
  agent: string;
  prompt: string;
  workspace: 'shared' | 'worktree';
  readonly: boolean;
  /** Role id from resolveRoles, when the parent asked for one. */
  commands?: string[];
  role?: string;
  /** Model id to ask the agent for after session/new (ACP setConfigOption). Absent when the role has no resolvable model. */
  model?: string;
  /** Role id recorded on the child session row. */
  teamRole?: string;
  /** Position recorded on the child session row. */
  teamPosition?: string;
}

export interface SendPayload {
  text: string;
}

export interface SessionRequest {
  id: string;
  kind: RequestKind;
  parentId: string;
  targetId: string | null;
  payload: Record<string, unknown>;
  permissionId: string | null;
  status: RequestStatus;
  result: Record<string, unknown> | null;
  requestedAt: string;
}

interface RequestRow {
  id: string;
  kind: RequestKind;
  parentId: string;
  targetId: string | null;
  payload: string;
  permissionId: string | null;
  status: RequestStatus;
  result: string | null;
  requestedAt: string;
}

const REQUEST_SELECT = `SELECT id, kind, parent_session_id AS parentId, target_session_id AS targetId, payload_json AS payload, permission_id AS permissionId,
  status, result_json AS result, requested_at AS requestedAt FROM session_requests`;

const parseObject = (text: string | null): Record<string, unknown> | null => {
  if (!text) return null;
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

const toRequest = (row: RequestRow): SessionRequest => ({
  id: row.id,
  kind: row.kind,
  parentId: row.parentId,
  targetId: row.targetId,
  payload: parseObject(row.payload) ?? {},
  permissionId: row.permissionId,
  status: row.status,
  result: parseObject(row.result),
  requestedAt: row.requestedAt,
});

export function createSessionRequest(
  db: AccDatabase,
  input: { kind: RequestKind; parentId: string; targetId?: string; payload: StartPayload | SendPayload; permissionId?: string; now?: number }
): string {
  const id = ulid(input.now);
  db.$sqlite
    .prepare(
      "INSERT INTO session_requests (id, kind, parent_session_id, target_session_id, payload_json, permission_id, status, requested_at) VALUES (?, ?, ?, ?, ?, ?, 'queued', ?)"
    )
    .run(
      id,
      input.kind,
      input.parentId,
      input.targetId ?? null,
      JSON.stringify(input.payload),
      input.permissionId ?? null,
      new Date(input.now ?? Date.now()).toISOString()
    );
  return id;
}

export function getSessionRequest(db: AccDatabase, id: string): SessionRequest | null {
  const row = db.$sqlite.prepare(`${REQUEST_SELECT} WHERE id = ?`).get(id) as unknown as RequestRow | undefined;
  return row ? toRequest(row) : null;
}

/** Take the queued requests, oldest first, and mark them `handling` so a second reader does not take them again. */
export function claimSessionRequests(db: AccDatabase, now = Date.now()): SessionRequest[] {
  const sqlite = db.$sqlite;
  sqlite.exec('BEGIN IMMEDIATE');
  try {
    const rows = sqlite.prepare(`${REQUEST_SELECT} WHERE status = 'queued' ORDER BY requested_at ASC, id ASC LIMIT 20`).all() as unknown as RequestRow[];
    const mark = sqlite.prepare("UPDATE session_requests SET status = 'handling', handled_at = ? WHERE id = ? AND status = 'queued'");
    const at = new Date(now).toISOString();
    for (const row of rows) mark.run(at, row.id);
    sqlite.exec('COMMIT');
    return rows.map((row) => toRequest({ ...row, status: 'handling' }));
  } catch (error) {
    sqlite.exec('ROLLBACK');
    throw error;
  }
}

/** Answer a request. The answer is `ok` with the data the caller waits for, or an error text for the calling agent. */
export function finishSessionRequest(
  db: AccDatabase,
  id: string,
  outcome: { ok: true; result: Record<string, unknown>; targetId?: string } | { ok: false; error: string },
  now = Date.now()
): void {
  const at = new Date(now).toISOString();
  if (outcome.ok)
    db.$sqlite
      .prepare(
        "UPDATE session_requests SET status = 'done', result_json = ?, target_session_id = COALESCE(?, target_session_id), handled_at = ? WHERE id = ? AND status IN ('queued', 'handling')"
      )
      .run(JSON.stringify(outcome.result), outcome.targetId ?? null, at, id);
  else
    db.$sqlite
      .prepare("UPDATE session_requests SET status = 'error', result_json = ?, handled_at = ? WHERE id = ? AND status IN ('queued', 'handling')")
      .run(JSON.stringify({ error: outcome.error }), at, id);
}

/** Withdraw a request nobody picked up. False when it was already taken or answered. */
export function cancelSessionRequest(db: AccDatabase, id: string, now = Date.now()): boolean {
  const info = db.$sqlite
    .prepare("UPDATE session_requests SET status = 'cancelled', handled_at = ? WHERE id = ? AND status = 'queued'")
    .run(new Date(now).toISOString(), id);
  return Number(info.changes) > 0;
}

/** Close every request of a session that is still open: its parent stopped, so nobody waits for the answer. */
export function cancelRequestsOf(db: AccDatabase, parentId: string, now = Date.now()): number {
  const info = db.$sqlite
    .prepare(
      "UPDATE session_requests SET status = 'cancelled', result_json = ?, handled_at = ? WHERE parent_session_id = ? AND status IN ('queued', 'handling')"
    )
    .run(JSON.stringify({ error: 'The session that asked was stopped' }), new Date(now).toISOString(), parentId);
  return Number(info.changes);
}

/* ------------------------------------------------------------------------------------------------ the broker's heartbeat */

export interface BrokerBeat {
  beatAt: number;
  maxHosts: number;
  liveHosts: number;
  pid: number;
}

export function writeBrokerBeat(db: AccDatabase, beat: BrokerBeat): void {
  db.$sqlite
    .prepare(
      `INSERT INTO child_broker (id, beat_at, max_hosts, live_hosts, pid) VALUES (1, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET beat_at = excluded.beat_at, max_hosts = excluded.max_hosts, live_hosts = excluded.live_hosts, pid = excluded.pid`
    )
    .run(beat.beatAt, beat.maxHosts, beat.liveHosts, beat.pid);
}

/** The broker's last beat, or null when it never beat or the last beat is older than `BROKER_FRESH_MS`. */
export function readBrokerBeat(db: AccDatabase, now = Date.now()): BrokerBeat | null {
  const row = db.$sqlite.prepare('SELECT beat_at AS beatAt, max_hosts AS maxHosts, live_hosts AS liveHosts, pid FROM child_broker WHERE id = 1').get() as
    BrokerBeat | undefined;
  return row && now - row.beatAt <= BROKER_FRESH_MS ? row : null;
}
