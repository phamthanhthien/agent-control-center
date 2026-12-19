import { existsSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { contentHash, pruneConfigBackups, trimTrailingSlashes } from '@acc/core';
import type { AgentEvent } from '@acc/core';
import type { AccDatabase } from '../client.js';
import { ulid } from '../ids.js';
import { attributeMcpRecalls, matchMcpCalls } from './mcp.js';
import { ACC_MCP_SERVER_NAMES, ensureWorkspace, repoRootOf } from './workspaceAuto.js';
import { GHOST_MAX_MS } from '../migrations.js';
import { trashedAt } from '../registry/trash.js';
import { gitFilesProbe, type GitFilesProbe } from './gitFiles.js';
import { DEFAULT_RETENTION_DAYS, pruneTelemetry, type PruneResult } from './prune.js';

/** A session with no event for 30 minutes is idle (26/11/2026: was 10 minutes). */
export const IDLE_AFTER_MS = 30 * 60_000;
/**
 * Default for "ended without a stop event". A killed process never sends `session.end`, so a session that stays
 * silent past its tool's own idle rule is closed with `end_reason = 'no-stop-event'`.
 */
export const END_AFTER_IDLE_MS = 60 * 60_000;
/**
 * Per tool: Kiro (CLI 2.x and IDE) has no session-end event at all, Codex ends idle sessions itself after 30 minutes, so
 * one hour of silence means the process is gone. Cursor and Claude Code send `sessionEnd`/`SessionEnd` when a window or
 * process closes normally, so we wait a day before assuming it was lost.
 */
export const END_AFTER_BY_TARGET: Record<string, number> = {
  kiro: 60 * 60_000,
  codex: 60 * 60_000,
  cursor: 24 * 3600_000,
  'claude-code': 24 * 3600_000,
};
export const NO_STOP_REASON = 'no-stop-event';
/** Kiro IDE sends both PostToolUse (write tool) and PostFileSave for one edit. Within this window they are one edit. */
// Kiro IDE reports one agent write as PostToolUse plus PostFile*, up to a few seconds apart.
const SAME_EDIT_MS = 5000;
// Two hooks that report the same file write (PostFileCreate then PostFileSave, Cursor and Claude hooks) land within this window.
const DOUBLE_FIRE_MS = 2000;
const LIFECYCLE_TYPES = new Set(['session.start', 'session.end', 'turn.start', 'turn.stop', 'context.compact']);
export const INFER_GAP_MS = 30 * 60_000;
export const SPOOL_MAX_BYTES = 50 * 1024 * 1024;
const RULE_TOOLS = new Set(['get_rules', 'get_skill', 'search', 'find_skill', 'find_rule']);
const KNOWN_TYPES = new Set([
  'session.start',
  'session.end',
  'turn.start',
  'turn.stop',
  'agent.reply',
  'agent.thought',
  'turn.error',
  'tool.call',
  'tool.failed',
  'guard.block',
  'scope.dirty',
  'mcp.call',
  'file.edit',
  'shell.exec',
  'subagent.start',
  'subagent.stop',
  'context.compact',
  'model.switch',
  'rules.loaded',
  'spec.task',
]);

export interface IngestOptions {
  spoolDir: string;
  machineId: string;
  memberId?: string;
  /** Epoch ms used as "now". Tests pass a fixed value. */
  now?: number;
  /** MCP server names that mean ACC. Defaults to the current key and the old `acc`; the caller adds the ids of registry/mcp/servers.yaml. */
  accServerNames?: string[];
  /** True when the rule artifact behind a managed file is `locked` or `critical`. */
  isLocked?: (workspaceId: string, relPath: string) => boolean;
  /** Run retention at most once a day. Default true. */
  autoPrune?: boolean;
  retentionDays?: number;
  /** Where the once-a-day prune stamp lives. Defaults to the spool's parent directory. */
  stateDir?: string;
  /** Files a session changed, read from git when a turn or session ends. Tests inject a fake. */
  gitFiles?: GitFilesProbe;
}

export interface IngestResult {
  files: number;
  events: number;
  sessions: number;
  duplicates: number;
  malformed: number;
  /** Events from folders that are not in a git repository. Counted and dropped, nothing about them is stored. */
  droppedUnregistered: number;
  /** `session.end` events for sessions that never started and lasted under 2 s. Counted and dropped. */
  ignoredGhosts: number;
  spoolOverflow: boolean;
  matchedMcpCalls: number;
  pruned: PruneResult | null;
}

interface Workspace {
  id: string;
  path: string;
}

interface SessionState {
  id: string;
  targetId: string;
  workspaceId: string;
  workspacePath: string;
  startedMs: number;
  lastMs: number;
  endedMs: number | null;
  seq: number;
  inferred: boolean;
  /** An ACP session: `AcpRecorder` writes its events, so hook events for the same chat are dropped. */
  acp: boolean;
}

function fold(value: string): string {
  return process.platform === 'win32' || process.platform === 'darwin' ? value.toLowerCase() : value;
}

function norm(value: string): string {
  return trimTrailingSlashes(value.replace(/\\/g, '/'));
}

function gitDirOf(root: string): string | null {
  const dotGit = path.join(root, '.git');
  try {
    if (statSync(dotGit).isDirectory()) return dotGit;
    const match = /^gitdir:\s*(.+)$/m.exec(readFileSync(dotGit, 'utf8'));
    if (!match?.[1]) return null;
    return path.resolve(root, match[1].trim());
  } catch {
    return null;
  }
}

function branchOf(root: string): string | null {
  const gitDir = gitDirOf(root);
  if (!gitDir) return null;
  try {
    const head = readFileSync(path.join(gitDir, 'HEAD'), 'utf8').trim();
    return head.startsWith('ref: refs/heads/') ? head.slice('ref: refs/heads/'.length) : null;
  } catch {
    return null;
  }
}

/** Map an event root onto a registered workspace by longest path prefix. Git worktrees resolve through their `.git` file. */
export function mapWorkspace(root: string, workspaces: Workspace[]): { workspace: Workspace; offset: string } | null {
  const pick = (candidate: string): { workspace: Workspace; offset: string } | null => {
    const target = fold(norm(candidate));
    let best: Workspace | null = null;
    for (const workspace of workspaces) {
      const base = fold(norm(workspace.path));
      if ((target === base || target.startsWith(`${base}/`)) && (!best || base.length > fold(norm(best.path)).length)) best = workspace;
    }
    if (!best) return null;
    return { workspace: best, offset: norm(candidate).slice(norm(best.path).length).replace(/^\//, '') };
  };
  const direct = pick(root);
  if (direct) return direct;
  const gitDir = gitDirOf(root);
  const marker = '/.git/worktrees/';
  const posix = gitDir ? norm(gitDir) : '';
  if (posix.includes(marker)) {
    const main = pick(posix.slice(0, posix.indexOf(marker)));
    if (main) return { workspace: main.workspace, offset: '' };
  }
  return null;
}

/** Kiro names MCP tools `@server/tool` (kiro-cli 2.x) or `mcp_server_tool` (V3); show them that way. */
function kiroToolName(event: AgentEvent): string {
  if (!event.mcp) return event.tool?.name ?? 'unknown';
  if (event.target === 'kiro') return /^[a-z]/.test(event.native) ? `@${event.mcp.server}/${event.mcp.tool}` : `mcp_${event.mcp.server}_${event.mcp.tool}`;
  return event.tool?.name ?? event.mcp.tool;
}

function percentile95(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)] ?? null;
}

function parseLines(text: string, into: AgentEvent[], stats: { malformed: number }): void {
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const event = JSON.parse(line) as AgentEvent;
      if (
        event &&
        event.v === 1 &&
        typeof event.target === 'string' &&
        typeof event.native === 'string' &&
        typeof event.ts === 'number' &&
        KNOWN_TYPES.has(event.type)
      )
        into.push(event);
      else stats.malformed += 1;
    } catch {
      stats.malformed += 1;
    }
  }
}

/** Drop the oldest spool files until the directory is back under the cap. */
function enforceSpoolCap(dir: string): boolean {
  let names: { file: string; size: number; mtime: number }[];
  try {
    names = readdirSync(dir)
      .filter((name) => name.endsWith('.ndjson') || name.endsWith('.done'))
      .map((name) => ({ file: path.join(dir, name), size: statSync(path.join(dir, name)).size, mtime: statSync(path.join(dir, name)).mtimeMs }));
  } catch {
    return false;
  }
  let total = names.reduce((sum, item) => sum + item.size, 0);
  let overflow = false;
  for (const item of names.sort((a, b) => a.mtime - b.mtime)) {
    if (total <= SPOOL_MAX_BYTES) break;
    try {
      unlinkSync(item.file);
      total -= item.size;
      overflow = true;
    } catch {
      // Someone else removed or locked it.
    }
  }
  return overflow;
}

interface Batch {
  events: AgentEvent[];
  recovered: boolean;
}

/**
 * Move the spool into the database. Synchronous and safe to call concurrently with hooks:
 * a spool file is renamed to `.done` before it is read and deleted only after the transaction commits.
 */
export function ingestSpool(db: AccDatabase, options: IngestOptions, depth = 0): IngestResult {
  const sqlite = db.$sqlite;
  const now = options.now ?? Date.now();
  const accServers = [...new Set([...ACC_MCP_SERVER_NAMES, ...(options.accServerNames ?? [])])];
  const result: IngestResult = {
    files: 0,
    events: 0,
    sessions: 0,
    duplicates: 0,
    malformed: 0,
    droppedUnregistered: 0,
    ignoredGhosts: 0,
    spoolOverflow: false,
    matchedMcpCalls: 0,
    pruned: null,
  };
  const dir = options.spoolDir;
  const stats = { malformed: 0 };

  if (existsSync(dir)) result.spoolOverflow = enforceSpoolCap(dir);

  // 1. Claim files. `.done` leftovers come from an earlier run that crashed after the rename.
  const claimed: { file: string; recovered: boolean; bytes: number }[] = [];
  if (existsSync(dir)) {
    for (const name of readdirSync(dir).sort()) {
      const full = path.join(dir, name);
      if (name.endsWith('.done')) claimed.push({ file: full, recovered: true, bytes: 0 });
      else if (name.endsWith('.ndjson')) {
        try {
          renameSync(full, `${full}.done`);
          claimed.push({ file: `${full}.done`, recovered: false, bytes: 0 });
        } catch {
          // Windows keeps files open by other processes locked. Next run picks it up.
        }
      }
    }
  }
  result.files = claimed.length;

  const workspaces = (sqlite.prepare('SELECT id, path FROM workspaces').all() as { id: string; path: string }[]).map((row) => ({ id: row.id, path: row.path }));
  const sessions = new Map<string, SessionState>();
  const touched = new Set<string>();
  // Sessions that reached the end of a turn or of the session in this run: their shell edits are read back from git.
  const settled = new Set<string>();
  const health = new Map<string, { target: string; ws: string; native: string; count: number; last: number; ms: number[]; problem: string | null }>();
  const seenUse = new Set<string>();
  const accNames = new Set(accServers);

  const insertEvent = sqlite.prepare(
    'INSERT INTO agent_events (id, session_id, seq, ts, type, native, tool, category, path, ok, duration_ms, meta_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );
  const findDup = sqlite.prepare(
    "SELECT 1 AS hit FROM agent_events WHERE session_id = ? AND ts = ? AND native = ? AND type = ? AND COALESCE(path, '') = ? AND COALESCE(tool, '') = ? LIMIT 1"
  );
  const lastLifecycle = sqlite.prepare(
    "SELECT ts FROM agent_events WHERE session_id = ? AND type = ? AND native = ? AND COALESCE(json_extract(meta_json, '$.turn'), '') = ? ORDER BY seq DESC LIMIT 1"
  );
  const lifecycleSeen = new Map<string, number>();
  const lastEditRow = sqlite.prepare(
    "SELECT id, ts, native, meta_json AS metaJson FROM agent_events WHERE session_id = ? AND type = 'file.edit' AND path = ? ORDER BY seq DESC LIMIT 1"
  );
  const setEditOp = sqlite.prepare("UPDATE agent_events SET meta_json = json_set(COALESCE(meta_json, '{}'), '$.op', ?) WHERE id = ?");
  const findUse = sqlite.prepare(
    "SELECT 1 AS hit FROM agent_events WHERE session_id = ? AND type = ? AND COALESCE(path, '') = ? AND json_extract(meta_json, '$.useId') = ? LIMIT 1"
  );
  const managedRow = sqlite.prepare(
    "SELECT hash, status FROM managed_files WHERE workspace_id = ? AND path = ? AND scope = 'workspace' AND status IN ('managed', 'drift')"
  );
  const upsertFile = sqlite.prepare(
    `INSERT INTO agent_session_files (session_id, path, edits, added, removed, managed, locked, first_at, last_at) VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (session_id, path) DO UPDATE SET edits = edits + 1,
       added = CASE WHEN excluded.added IS NULL THEN added ELSE COALESCE(added, 0) + excluded.added END,
       removed = CASE WHEN excluded.removed IS NULL THEN removed ELSE COALESCE(removed, 0) + excluded.removed END,
       managed = MAX(managed, excluded.managed), locked = MAX(locked, excluded.locked),
       first_at = MIN(first_at, excluded.first_at), last_at = MAX(last_at, excluded.last_at)`
  );
  const driftExists = sqlite.prepare("SELECT 1 AS hit FROM drift_events WHERE session_id = ? AND path = ? AND detected_by = 'agent-session' LIMIT 1");
  const insertDrift = sqlite.prepare(
    "INSERT INTO drift_events (id, workspace_id, machine_id, path, expected_hash, actual_hash, detected_by, resolved_at, session_id) VALUES (?, ?, ?, ?, ?, ?, 'agent-session', NULL, ?)"
  );

  const loadBatches = (): Batch[] => {
    const out: Batch[] = [];
    for (const item of claimed) {
      const events: AgentEvent[] = [];
      try {
        const buffer = readFileSync(item.file);
        item.bytes = buffer.length;
        parseLines(buffer.toString('utf8'), events, stats);
      } catch {
        continue;
      }
      out.push({ events, recovered: item.recovered });
    }
    return out;
  };

  const resolveSession = (event: AgentEvent, workspace: Workspace): SessionState => {
    const eventMs = event.ts;
    const iso = new Date(eventMs).toISOString();
    let key: string;
    let row: Record<string, unknown> | undefined;
    if (event.sessionKey) {
      key = `${event.target}|${event.sessionKey}`;
      const cached = sessions.get(key);
      if (cached) return cached;
      row = sqlite
        .prepare('SELECT * FROM agent_sessions WHERE target_id = ? AND machine_id = ? AND native_id = ?')
        .get(event.target, options.machineId, event.sessionKey) as Record<string, unknown> | undefined;
      // An agent that joined an ACP session has its own native id, which no agent_sessions row carries. Its hook events belong to
      // that session (and are dropped like the first agent's, below), not to a new one.
      row ??= sqlite
        .prepare('SELECT s.* FROM session_participants p JOIN agent_sessions s ON s.id = p.session_id WHERE p.native_id = ? AND s.machine_id = ? LIMIT 1')
        .get(event.sessionKey, options.machineId) as Record<string, unknown> | undefined;
    } else {
      key = `${event.target}|${workspace.id}|inferred`;
      const cached = sessions.get(key);
      if (cached && eventMs - cached.lastMs <= INFER_GAP_MS) return cached;
      if (!cached) {
        row = sqlite
          .prepare(
            'SELECT * FROM agent_sessions WHERE target_id = ? AND workspace_id = ? AND inferred = 1 AND machine_id = ? ORDER BY last_event_at DESC LIMIT 1'
          )
          .get(event.target, workspace.id, options.machineId) as Record<string, unknown> | undefined;
        if (row && eventMs - Date.parse(String(row.last_event_at)) > INFER_GAP_MS) row = undefined;
      }
    }
    let state: SessionState;
    if (row) {
      const max = sqlite.prepare('SELECT COALESCE(MAX(seq), 0) AS seq FROM agent_events WHERE session_id = ?').get(String(row.id)) as { seq: number };
      state = {
        id: String(row.id),
        targetId: String(row.target_id),
        workspaceId: String(row.workspace_id),
        workspacePath: workspace.path,
        startedMs: Date.parse(String(row.started_at)),
        lastMs: Date.parse(String(row.last_event_at)),
        endedMs: row.ended_at ? Date.parse(String(row.ended_at)) : null,
        seq: max.seq,
        inferred: Boolean(row.inferred),
        acp: row.source === 'acp',
      };
    } else {
      const branch = branchOf(event.root ?? workspace.path) ?? branchOf(workspace.path);
      const version = sqlite
        .prepare('SELECT rules_version AS v FROM sync_runs WHERE workspace_id = ? AND started_at <= ? ORDER BY started_at DESC LIMIT 1')
        .get(workspace.id, iso) as { v: string } | undefined;
      const id = ulid(eventMs);
      sqlite
        .prepare(
          `INSERT INTO agent_sessions (id, target_id, native_id, inferred, surface, workspace_id, machine_id, member_id, mode, model, git_branch, rules_version, started_at, last_event_at, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'running')`
        )
        .run(
          id,
          event.target,
          event.sessionKey,
          event.sessionKey ? 0 : 1,
          event.surface,
          workspace.id,
          options.machineId,
          options.memberId ?? 'me',
          event.mode ?? null,
          event.model ?? null,
          branch,
          version?.v ?? null,
          iso,
          iso
        );
      state = {
        id,
        targetId: event.target,
        workspaceId: workspace.id,
        workspacePath: workspace.path,
        startedMs: eventMs,
        lastMs: eventMs,
        endedMs: null,
        seq: 0,
        inferred: !event.sessionKey,
        acp: false,
      };
      result.sessions += 1;
    }
    sessions.set(key, state);
    return state;
  };

  const knownSession = sqlite.prepare('SELECT 1 AS hit FROM agent_sessions WHERE target_id = ? AND machine_id = ? AND native_id = ? LIMIT 1');
  const isOrphanEnd = (event: AgentEvent): boolean => {
    if (event.type !== 'session.end' || !event.sessionKey) return false;
    const lasted = event.end?.durationMs;
    if (lasted === undefined || lasted >= GHOST_MAX_MS) return false;
    if (sessions.has(`${event.target}|${event.sessionKey}`)) return false;
    return !knownSession.get(event.target, options.machineId, event.sessionKey);
  };

  const addEvent = (
    state: SessionState,
    ts: number,
    type: string,
    native: string,
    cols: { tool?: string; category?: string; path?: string; ok?: boolean; durationMs?: number; meta?: Record<string, unknown> }
  ): string => {
    state.seq += 1;
    const id = ulid(ts);
    const meta = cols.meta && Object.keys(cols.meta).length > 0 ? JSON.stringify(cols.meta) : null;
    insertEvent.run(
      id,
      state.id,
      state.seq,
      new Date(ts).toISOString(),
      type,
      native,
      cols.tool ?? null,
      cols.category ?? null,
      cols.path ?? null,
      cols.ok === undefined ? null : cols.ok ? 1 : 0,
      cols.durationMs ?? null,
      meta
    );
    return id;
  };

  const batches = loadBatches();
  const all: { event: AgentEvent; recovered: boolean }[] = [];
  for (const batch of batches) for (const event of batch.events) all.push({ event, recovered: batch.recovered });
  all.sort((a, b) => a.event.ts - b.event.ts);

  const apply = (): void => {
    for (const { event, recovered } of all) {
      let mapped = event.root ? mapWorkspace(event.root, workspaces) : null;
      if (!mapped && event.root) {
        // A repo that was never synced still gets recorded (user-level install): register it from its git root.
        const top = repoRootOf(event.root);
        // A deleted workspace stays deleted: its hooks may still fire from a user-level install.
        const deleted = top && options.stateDir ? trashedAt(options.stateDir, top) : undefined;
        if (top && !deleted) {
          const added = ensureWorkspace(db, top);
          if (added.created) workspaces.push({ id: added.id, path: added.path });
          mapped = mapWorkspace(event.root, workspaces);
        }
      }
      if (!mapped) {
        result.droppedUnregistered += 1;
        const key = `${event.target}|*|(unregistered)`;
        const h = health.get(key) ?? { target: event.target, ws: '*', native: '(unregistered)', count: 0, last: 0, ms: [], problem: null };
        h.count += 1;
        h.last = Math.max(h.last, event.ts);
        health.set(key, h);
        continue;
      }
      const { workspace, offset } = mapped;
      // Cursor sends `sessionEnd` for an empty chat tab it never started: no session, no events, 0 ms. Not a session.
      if (isOrphanEnd(event)) {
        result.ignoredGhosts += 1;
        continue;
      }
      const state = resolveSession(event, workspace);
      // kiro-cli runs its own hooks inside an ACP session. The recorder already stores the same prompt, tools and stop with its
      // own `seq`, so a hook copy would show the prompt as a second turn and collide on `seq`.
      if (state.acp && event.type !== 'guard.block' && event.type !== 'scope.dirty') {
        result.duplicates += 1;
        continue;
      }
      const eventPath = event.file?.path && !event.file.path.startsWith('<outside>/') && offset ? `${offset}/${event.file.path}` : event.file?.path;
      const rulesPath = event.rules?.file && !event.rules.file.startsWith('<outside>/') && offset ? `${offset}/${event.rules.file}` : event.rules?.file;
      const useId = event.tool?.useId;

      // Duplicates: same tool use and type (Cursor can also run Claude's hooks), or a replayed spool file.
      const dupPath = event.type === 'rules.loaded' ? rulesPath : eventPath;
      if (useId) {
        const mem = `${state.id}|${useId}|${event.type}|${dupPath ?? ''}`;
        if (seenUse.has(mem) || (findUse.get(state.id, event.type, dupPath ?? '', useId) as unknown)) {
          result.duplicates += 1;
          continue;
        }
        seenUse.add(mem);
      } else if (recovered && findDup.get(state.id, new Date(event.ts).toISOString(), event.native, event.type, dupPath ?? '', event.tool?.name ?? '')) {
        result.duplicates += 1;
        continue;
      }

      // Lifecycle events carry no tool use id. User-level and workspace-level hook files can both fire for one moment:
      // the same session, type, hook (and Cursor turn) within DOUBLE_FIRE_MS is one event. Turn events without a turn key are left alone.
      if (!useId && LIFECYCLE_TYPES.has(event.type) && (!event.type.startsWith('turn.') || event.turnKey)) {
        const key = `${state.id}|${event.type}|${event.native}|${event.turnKey ?? ''}`;
        let previous = lifecycleSeen.get(key);
        if (previous === undefined) {
          const row = lastLifecycle.get(state.id, event.type, event.native, event.turnKey ?? '') as { ts: string } | undefined;
          previous = row ? Date.parse(row.ts) : undefined;
        }
        if (previous !== undefined && Math.abs(event.ts - previous) <= DOUBLE_FIRE_MS) {
          result.duplicates += 1;
          continue;
        }
        lifecycleSeen.set(key, event.ts);
      }

      // One write reported by two hooks: the same path in the same session, from a different hook, within a short window.
      // The first row stays; a create wins over an edit, so PostFileCreate then PostFileSave is one create.
      if (event.type === 'file.edit' && eventPath) {
        const prev = lastEditRow.get(state.id, eventPath) as { id: string; ts: string; native: string; metaJson: string | null } | undefined;
        if (prev && prev.native !== event.native) {
          const fromTool = (name: string): boolean => !name.startsWith('PostFile');
          const window = fromTool(prev.native) !== fromTool(event.native) && event.target === 'kiro' ? SAME_EDIT_MS : DOUBLE_FIRE_MS;
          if (Math.abs(event.ts - Date.parse(prev.ts)) <= window) {
            if (event.file?.op === 'create') setEditOp.run('create', prev.id);
            result.duplicates += 1;
            continue;
          }
        }
      }

      touched.add(state.id);
      if (event.type === 'turn.stop' || event.type === 'session.end') settled.add(state.id);
      result.events += 1;
      state.lastMs = Math.max(state.lastMs, event.ts);
      state.startedMs = Math.min(state.startedMs, event.ts);
      if (state.endedMs !== null && event.ts > state.endedMs && event.type !== 'session.end') state.endedMs = null;

      const meta: Record<string, unknown> = {};
      if (useId) meta.useId = useId;
      if (event.cid) meta.cid = event.cid;
      // The tool name as the agent shows it (`@acc/get_rules`, `fs_write`); `tool` keeps the short MCP tool name.
      if (event.mcp) meta.rawTool = kiroToolName(event);
      if (event.turnKey) meta.turn = event.turnKey;
      if (typeof event.hookMs === 'number') meta.hookMs = event.hookMs;
      if (event.tool?.failure) meta.failure = event.tool.failure;
      if (typeof event.tool?.sig === 'string' && /^[a-f0-9]{16}$/.test(event.tool.sig)) meta.sig = event.tool.sig;
      if (event.type === 'guard.block' && event.guard && typeof event.guard.callHash === 'string' && /^[a-f0-9]{16}$/.test(event.guard.callHash)) {
        meta.callHash = event.guard.callHash;
        if (Number.isSafeInteger(event.guard.failures) && event.guard.failures > 0) meta.failures = event.guard.failures;
      }
      if (event.type === 'scope.dirty' && event.scope && Array.isArray(event.scope.pathHashes)) {
        meta.pathHashes = event.scope.pathHashes.slice(0, 100).filter((hash) => typeof hash === 'string' && /^[a-f0-9]{16}$/.test(hash));
        if (Number.isSafeInteger(event.scope.pathCount) && event.scope.pathCount > 0) meta.pathCount = event.scope.pathCount;
      }
      if (event.mcp) {
        meta.server = event.mcp.server;
        if (event.mcp.argKeys) meta.argKeys = event.mcp.argKeys;
      }
      if (event.shell) {
        meta.program = event.shell.program;
        if (event.shell.sub) meta.sub = event.shell.sub;
      }
      if (event.file) {
        meta.op = event.file.op;
        if (event.file.added !== undefined) meta.added = event.file.added;
        if (event.file.removed !== undefined) meta.removed = event.file.removed;
      }
      if (event.subagent) Object.assign(meta, { subagent: event.subagent });
      if (event.context?.pct !== undefined) meta.pct = event.context.pct;
      if (event.end) Object.assign(meta, { end: event.end });
      if (event.rules) meta.reason = event.rules.reason;
      if (event.probeKeys) meta.probeKeys = event.probeKeys;

      const tool = event.mcp?.tool ?? event.tool?.name;
      addEvent(state, event.ts, event.type, event.native, {
        tool,
        category: event.tool?.category ?? (event.mcp ? 'mcp' : undefined),
        path: event.type === 'rules.loaded' ? rulesPath : eventPath,
        ok: event.tool?.ok,
        durationMs: event.tool?.durationMs ?? event.end?.durationMs ?? event.subagent?.durationMs,
        meta,
      });

      // Session attributes learned from the event.
      if (state.acp) continue;
      const set: string[] = [];
      const args: unknown[] = [];
      if (event.model) {
        set.push('model = ?');
        args.push(event.model);
      }
      if (event.mode) {
        set.push('mode = ?');
        args.push(event.mode);
      }
      if (event.surface !== 'unknown') {
        set.push("surface = CASE WHEN surface = 'unknown' THEN ? ELSE surface END");
        args.push(event.surface);
      }
      if (event.context?.pct !== undefined) {
        set.push('context_peak_pct = MAX(COALESCE(context_peak_pct, 0), ?)');
        args.push(event.context.pct);
      }
      if (event.type === 'session.end') {
        state.endedMs = event.ts;
        set.push('ended_at = ?', 'end_reason = ?');
        args.push(new Date(event.ts).toISOString(), event.end?.reason ?? event.end?.status ?? 'ended');
      } else if (state.endedMs === null) {
        set.push('ended_at = NULL', 'end_reason = NULL');
      }
      if (set.length > 0) sqlite.prepare(`UPDATE agent_sessions SET ${set.join(', ')} WHERE id = ?`).run(...(args as never[]), state.id);

      // Derived events.
      if (event.type === 'mcp.call' && event.mcp && accNames.has(event.mcp.server) && RULE_TOOLS.has(event.mcp.tool)) {
        addEvent(state, event.ts, 'rules.fetched', event.native, {
          tool: event.mcp.tool,
          category: 'mcp',
          meta: { server: event.mcp.server, mcpTool: event.mcp.tool },
        });
      }
      if (event.type === 'file.edit' && eventPath && !eventPath.startsWith('<outside>/')) {
        const managed = managedRow.get(workspace.id, eventPath) as { hash: string; status: string } | undefined;
        const locked = managed ? Boolean(options.isLocked?.(workspace.id, eventPath)) : false;
        upsertFile.run(
          state.id,
          eventPath,
          event.file?.added ?? null,
          event.file?.removed ?? null,
          managed ? 1 : 0,
          locked ? 1 : 0,
          new Date(event.ts).toISOString(),
          new Date(event.ts).toISOString()
        );
        if (managed) {
          addEvent(state, event.ts, 'policy.managed_edit', event.native, { path: eventPath, meta: { status: managed.status } });
          if (locked) addEvent(state, event.ts, 'policy.locked_edit', event.native, { path: eventPath });
          const full = path.join(workspace.path, ...eventPath.split('/'));
          let actual: string | null = null;
          try {
            actual = readFileSync(full, 'utf8');
          } catch {
            actual = null;
          }
          const actualHash = actual === null ? null : contentHash(actual);
          if (actualHash !== managed.hash && !driftExists.get(state.id, eventPath)) {
            insertDrift.run(ulid(event.ts), workspace.id, options.machineId, eventPath, managed.hash, actualHash, state.id);
          }
        }
      } else if (event.type === 'file.edit' && eventPath) {
        upsertFile.run(
          state.id,
          eventPath,
          event.file?.added ?? null,
          event.file?.removed ?? null,
          0,
          0,
          new Date(event.ts).toISOString(),
          new Date(event.ts).toISOString()
        );
      }

      const hk = `${event.target}|${workspace.id}|${event.native}`;
      const h = health.get(hk) ?? { target: event.target, ws: workspace.id, native: event.native, count: 0, last: 0, ms: [], problem: null };
      h.count += 1;
      h.last = Math.max(h.last, event.ts);
      if (typeof event.hookMs === 'number') h.ms.push(event.hookMs);
      if (!event.sessionKey && event.target !== 'cursor') h.problem = 'missing session_id';
      health.set(hk, h);
    }
  };

  const finalize = (): void => {
    const mcpFetch = sqlite.prepare("SELECT 1 AS hit FROM agent_events WHERE session_id = ? AND type = 'rules.fetched' AND tool = 'get_rules' LIMIT 1");
    const managedCount = sqlite.prepare(
      "SELECT COUNT(*) AS n FROM managed_files WHERE workspace_id = ? AND (target_id = ? OR target_id = 'agents-md') AND status IN ('managed', 'drift')"
    );
    const counts = sqlite.prepare(
      `SELECT
        SUM(type = 'tool.call') AS toolCalls, SUM(type = 'tool.failed') AS toolFailures, SUM(type = 'file.edit') AS fileEdits,
        SUM(type = 'mcp.call') AS mcpCalls, SUM(type = 'subagent.stop') AS subagents, SUM(type = 'policy.locked_edit') AS locked,
        SUM(type = 'policy.managed_edit') AS managed, SUM(type = 'turn.stop') AS stops, SUM(type = 'turn.error') AS errors,
        SUM(type = 'turn.start') AS starts,
        COUNT(DISTINCT CASE WHEN type != 'session.end' THEN json_extract(meta_json, '$.turn') END) AS turnKeys
       FROM agent_events WHERE session_id = ?`
    );
    const loadedRules = sqlite.prepare(
      "SELECT 1 AS hit FROM agent_events e JOIN managed_files m ON m.path = e.path WHERE e.session_id = ? AND e.type = 'rules.loaded' LIMIT 1"
    );
    const feature = sqlite.prepare("SELECT path FROM agent_session_files WHERE session_id = ? AND path LIKE 'specs/%' ORDER BY last_at DESC LIMIT 1");
    const acpIds = new Set([...sessions.values()].filter((state) => state.acp).map((state) => state.id));
    for (const id of touched) {
      if (acpIds.has(id)) continue;
      const row = sqlite.prepare('SELECT target_id, workspace_id, git_branch FROM agent_sessions WHERE id = ?').get(id) as {
        target_id: string;
        workspace_id: string;
        git_branch: string | null;
      };
      const c = counts.get(id) as Record<string, number | null>;
      // Kiro has no turn id: a turn is a prompt (turn.start) or, when the prompt hook is missing, a stop.
      const stops = (c.stops ?? 0) + (c.errors ?? 0);
      const byEvents = Math.max(stops, c.starts ?? 0);
      const turns = row.target_id === 'kiro' ? byEvents : (c.turnKeys ?? 0) > 0 ? (c.turnKeys ?? 0) : byEvents;
      let rulesSource = 'none';
      if (mcpFetch.get(id)) rulesSource = 'mcp';
      else if (loadedRules.get(id) || ((managedCount.get(row.workspace_id, row.target_id) as { n: number }).n ?? 0) > 0) rulesSource = 'files';
      let specFeature: string | null = /^\d{3}-/.test(row.git_branch ?? '') ? row.git_branch : null;
      const edited = feature.get(id) as { path: string } | undefined;
      if (edited) specFeature = edited.path.split('/')[1] ?? specFeature;
      sqlite
        .prepare(
          'UPDATE agent_sessions SET turns = ?, tool_calls = ?, tool_failures = ?, file_edits = ?, mcp_calls = ?, subagents = ?, locked_edits = ?, managed_edits = ?, rules_source = ?, spec_feature = COALESCE(?, spec_feature) WHERE id = ?'
        )
        .run(
          turns,
          c.toolCalls ?? 0,
          c.toolFailures ?? 0,
          c.fileEdits ?? 0,
          c.mcpCalls ?? 0,
          c.subagents ?? 0,
          c.locked ?? 0,
          c.managed ?? 0,
          rulesSource,
          specFeature,
          id
        );
    }
    // Edits made through the shell never reach an editor hook. Read them back from git, marked by `edits = 0`.
    const probe = options.gitFiles ?? gitFilesProbe;
    const ranGit = sqlite.prepare(
      "SELECT 1 AS hit FROM agent_events WHERE session_id = ? AND type = 'shell.exec' AND json_extract(meta_json, '$.program') = 'git' AND json_extract(meta_json, '$.sub') IN ('commit', 'merge', 'rebase', 'cherry-pick') LIMIT 1"
    );
    const upsertGitFile = sqlite.prepare(
      `INSERT INTO agent_session_files (session_id, path, edits, added, removed, managed, locked, first_at, last_at) VALUES (?, ?, 0, ?, ?, 0, 0, ?, ?)
       ON CONFLICT (session_id, path) DO UPDATE SET added = excluded.added, removed = excluded.removed,
         first_at = excluded.first_at, last_at = excluded.last_at WHERE edits = 0`
    );
    for (const id of settled) {
      const state = [...sessions.values()].find((item) => item.id === id);
      if (!state) continue;
      let list: ReturnType<GitFilesProbe> = [];
      try {
        list = probe({ repo: state.workspacePath, startMs: state.startedMs, endMs: state.lastMs, committed: Boolean(ranGit.get(id)) });
      } catch {
        list = [];
      }
      const keep = list.map((file) => file.path);
      sqlite
        .prepare('DELETE FROM agent_session_files WHERE session_id = ? AND edits = 0 AND path NOT IN (SELECT value FROM json_each(?))')
        .run(id, JSON.stringify(keep));
      for (const file of list) {
        const at = new Date(Math.min(Math.max(file.at, state.startedMs), Math.max(state.lastMs, state.startedMs))).toISOString();
        upsertGitFile.run(id, file.path, file.added, file.removed, at, at);
      }
    }
    for (const id of touched) {
      const state = [...sessions.values()].find((item) => item.id === id);
      if (state)
        sqlite
          .prepare('UPDATE agent_sessions SET last_event_at = MAX(last_event_at, ?), started_at = MIN(started_at, ?) WHERE id = ?')
          .run(new Date(state.lastMs).toISOString(), new Date(state.startedMs).toISOString(), id);
    }
    // Status of every open session, not just the ones that got events: idle and ended depend on the clock.
    const open = sqlite
      .prepare(
        "SELECT id, target_id AS target, last_event_at AS last, ended_at AS ended, end_reason AS reason FROM agent_sessions WHERE status IN ('running', 'idle') OR id IN (SELECT value FROM json_each(?))"
      )
      .all(JSON.stringify([...touched])) as {
      id: string;
      target: string;
      last: string;
      ended: string | null;
      reason: string | null;
    }[];
    // A failed turn marks the session `error` only until the next turn starts or stops: a chat resumed after an old failure is live again.
    const errorCount = sqlite.prepare(
      `SELECT COUNT(*) AS n FROM agent_events e WHERE e.session_id = ? AND e.type = 'turn.error'
         AND NOT EXISTS (SELECT 1 FROM agent_events o WHERE o.session_id = e.session_id AND o.seq > e.seq AND o.type IN ('turn.start', 'turn.stop'))`
    );
    for (const session of open) {
      const failed = ((errorCount.get(session.id) as { n: number }).n ?? 0) > 0 || /error/i.test(session.reason ?? '');
      const age = now - Date.parse(session.last);
      let status: string;
      let ended = session.ended;
      let reason = session.reason;
      if (failed) status = 'error';
      else if (session.ended) status = 'ended';
      else if (age >= (END_AFTER_BY_TARGET[session.target] ?? END_AFTER_IDLE_MS)) {
        status = 'ended';
        ended = session.last;
        reason = NO_STOP_REASON;
      } else status = age >= IDLE_AFTER_MS ? 'idle' : 'running';
      sqlite.prepare('UPDATE agent_sessions SET status = ?, ended_at = ?, end_reason = ? WHERE id = ?').run(status, ended, reason, session.id);
    }
    const upsertHealth = sqlite.prepare(
      `INSERT INTO hook_health (target_id, workspace_id, native, last_seen_at, count, p95_ms, last_problem) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (target_id, workspace_id, native) DO UPDATE SET last_seen_at = MAX(COALESCE(last_seen_at, ''), excluded.last_seen_at),
         count = count + excluded.count, p95_ms = COALESCE(excluded.p95_ms, p95_ms), last_problem = COALESCE(excluded.last_problem, last_problem)`
    );
    for (const h of health.values()) upsertHealth.run(h.target, h.ws, h.native, new Date(h.last).toISOString(), h.count, percentile95(h.ms), h.problem);
    if (result.spoolOverflow) upsertHealth.run('*', '*', 'spool', new Date(now).toISOString(), 0, null, 'spool overflow');
  };

  // 2. One transaction per run. A failure rolls everything back and the `.done` files stay for the next run.
  sqlite.exec('BEGIN IMMEDIATE');
  try {
    apply();
    finalize();
    result.matchedMcpCalls = matchMcpCalls(db, accServers);
    attributeMcpRecalls(db);
    sqlite.exec('COMMIT');
  } catch (error) {
    sqlite.exec('ROLLBACK');
    throw error;
  }

  // 3. A hook may append between our read and now (it opened the file before the rename). Keep those lines for the next pass.
  let late = false;
  for (const item of claimed) {
    try {
      if (item.bytes > 0 && statSync(item.file).size > item.bytes) {
        const tail = readFileSync(item.file).subarray(item.bytes);
        writeFileSync(path.join(dir, `late-${ulid(now)}.ndjson`), tail);
        late = true;
      }
    } catch {
      // Already gone.
    }
    try {
      unlinkSync(item.file);
    } catch {
      // Left for the next run; replaying it is safe because recovered files are de-duplicated.
    }
  }
  if (late && depth < 2) {
    const again = ingestSpool(db, { ...options, autoPrune: false }, depth + 1);
    result.events += again.events;
    result.sessions += again.sessions;
    result.duplicates += again.duplicates;
    result.droppedUnregistered += again.droppedUnregistered;
    result.ignoredGhosts += again.ignoredGhosts;
  }
  result.malformed = stats.malformed;

  if (options.autoPrune !== false) result.pruned = maybePrune(db, options, now);
  return result;
}

function maybePrune(db: AccDatabase, options: IngestOptions, now: number): PruneResult | null {
  const stateDir = options.stateDir ?? path.dirname(options.spoolDir);
  const stamp = path.join(stateDir, 'prune.stamp');
  try {
    const last = Number(readFileSync(stamp, 'utf8').trim());
    if (Number.isFinite(last) && now - last < 86_400_000) return null;
  } catch {
    // No stamp yet.
  }
  const pruned = pruneTelemetry(db, { days: options.retentionDays ?? DEFAULT_RETENTION_DAYS, now });
  try {
    pruneConfigBackups(stateDir, now);
    writeFileSync(stamp, String(now));
  } catch {
    // Telemetry is already pruned. Retry backup pruning on the next ingest if the state dir could not be updated.
  }
  return pruned;
}
