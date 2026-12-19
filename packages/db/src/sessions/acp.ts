import { rmSync } from 'node:fs';
import path from 'node:path';
import { contentHash, replacePrivateBlocks, trimTrailingSlashes, type ContentEdit, type ContentRecord } from '@acc/core';
import { capText, firstShell, failureSignature, sigHash, isSensitivePath, redactJson, redactText } from '@acc/hooks-runtime';
import type { AccDatabase } from '../client.js';
import { ulid } from '../ids.js';
import { CONTENT_DIR, storeSessionContent, toStored, type ContentItem } from './content.js';
import { markParticipantSeen, registerParticipant } from './participants.js';

/*
 * Sessions that ACC itself runs over the Agent Client Protocol (`acc run`, the dashboard Agents page). They are ordinary rows
 * of agent_sessions (source = 'acp') with the same events and content records the hooks and the importer write, so the
 * Sessions list and the timeline show them without a special case.
 *
 * PRIVACY: the same rules as the hooks. Every text goes through redactText and capText, secrets in tool inputs through
 * redactJson, and `.env` or key files keep only their path.
 *
 * OWNER DECISION (02/12/2026): ACP chat content is stored even when the workspace content switch is off. The user typed
 * this chat into ACC itself, and without it the chat page would be empty after a reload. The switch (`acc content off`)
 * only stops the hooks and the importer from recording content of sessions started in other tools. Do not make this
 * path read the switch without asking the owner.
 */

export const ACP_SOURCE = 'acp';
/** `end_reason` of a session that ended because the server that hosted it stopped. Only these can be resumed. */
export const RESUMABLE_END = 'server-stop';
export type AcpTarget = 'kiro' | 'cursor' | (string & {});

const OUTPUT_CAP = 24_000;
/**
 * Recorders with a turn in progress, per ACC session. A session with several agents is idle only when none of them has a turn
 * open. All agents of a session run in one process, so memory is enough; a crash leaves nothing behind that could stick.
 */
const OPEN_TURNS = new Map<string, Set<AcpRecorder>>();
const openTurnsOf = (id: string): Set<AcpRecorder> => {
  let set = OPEN_TURNS.get(id);
  if (!set) OPEN_TURNS.set(id, (set = new Set()));
  return set;
};

function clean(text: string, cap?: number): string {
  return capText(redactText(replacePrivateBlocks(text, '[private block removed]')), cap);
}

/** One finished tool call of the agent, in the shape the recorder needs. */
export interface AcpToolStep {
  /** ACP `toolCallId`. */
  id: string;
  /** The agent's own tool name, or its title when it has none. */
  name: string;
  /** ACP `ToolKind`: read, edit, delete, move, search, execute, think, fetch, switch_mode, other. */
  kind: string;
  ok: boolean;
  input?: unknown;
  output?: string;
  command?: string;
  diffs?: { path: string; oldText?: string | null; newText: string }[];
  durationMs?: number;
}

interface Pending {
  type: string;
  tool?: string;
  category?: string;
  path?: string;
  ok?: boolean;
  durationMs?: number;
  meta?: Record<string, unknown>;
  content?: Omit<ContentRecord, 'v' | 'target' | 'surface' | 'native' | 'sessionKey' | 'ts' | 'cid'>;
  edit?: { path: string; added: number; removed: number };
  /** Id and seq of an event written earlier (the running row of a tool call): update it in place instead of inserting. */
  update?: { id: string; seq: number };
  /** Remember the id of the event this inserts under this tool use id, so the end of the call can update it. */
  register?: string;
}

const CATEGORY: Record<string, string> = {
  read: 'read',
  search: 'search',
  fetch: 'web',
  execute: 'shell',
  edit: 'write',
  delete: 'write',
  move: 'write',
  think: 'task',
};

function countLines(text: string | undefined): number {
  return text ? text.split('\n').length - (text.endsWith('\n') ? 1 : 0) : 0;
}

function relative(file: string, root: string): string {
  const posix = file.replace(/\\/g, '/');
  const base = trimTrailingSlashes(root.replace(/\\/g, '/'));
  if (base && (posix === base || posix.startsWith(`${base}/`))) return posix.slice(base.length).replace(/^\//, '') || posix;
  return posix.startsWith('/') || /^[A-Za-z]:\//.test(posix) ? `<outside>/${path.posix.basename(posix)}` : posix;
}

/**
 * Cursor sends a unified-diff style pair (`-- /dev/null` and `++ b/<path>` + the text) where Kiro sends old and new text.
 * Both end up as {old, new}: a header line is dropped and `/dev/null` means the file did not exist.
 */
export function normalizeDiff(diff: { oldText?: string | null; newText: string }): { old?: string; new: string; created: boolean } {
  let next = diff.newText;
  let old = diff.oldText ?? undefined;
  let created = old === undefined;
  if (old !== undefined && /^-- /.test(old)) {
    created = /^-- \/dev\/null/.test(old);
    old = undefined;
  }
  if (/^\+\+ /.test(next)) next = next.replace(/^\+\+ [^\n]*\n?/, '');
  return { ...(old === undefined ? {} : { old }), new: next, created };
}

/** Build the event rows (and the content next to them) of one finished tool call. Pure. */
export function toolPending(step: AcpToolStep, cwd: string, turnKey: string): Pending[] {
  const meta = { turn: turnKey, useId: step.id };
  const category = CATEGORY[step.kind] ?? 'other';
  const output = step.output === undefined ? undefined : clean(step.output, OUTPUT_CAP);
  const json = step.input === undefined ? undefined : typeof step.input === 'string' ? step.input : redactJson(step.input);
  const input = json === undefined ? undefined : clean(json);
  const out: Pending[] = [];
  const call: Pending = {
    type: 'tool.call',
    tool: step.name,
    category,
    ok: step.ok,
    ...(step.durationMs === undefined ? {} : { durationMs: step.durationMs }),
    meta,
  };
  out.push(call);
  if (step.command) {
    const parsed = firstShell(step.command, 'program+sub');
    out.push({
      type: 'shell.exec',
      tool: step.name,
      category: 'shell',
      ok: step.ok,
      meta: { ...meta, program: parsed?.program ?? 'unknown', ...(parsed?.sub ? { sub: parsed.sub } : {}) },
      content: { kind: 'shell', tool: step.name, useId: step.id, input, output, ok: step.ok, command: clean(step.command) },
    });
  } else if (step.diffs && step.diffs.length > 0) {
    for (const diff of step.diffs) {
      const rel = relative(diff.path, cwd);
      const fixed = normalizeDiff(diff);
      const op: ContentEdit['op'] = step.kind === 'delete' ? 'delete' : fixed.created ? 'create' : 'edit';
      const edit: ContentEdit = isSensitivePath(diff.path)
        ? { path: rel, op, redacted: true }
        : { path: rel, op, ...(fixed.old === undefined ? {} : { old: clean(fixed.old) }), new: clean(fixed.new) };
      const added = op === 'delete' ? 0 : countLines(edit.new);
      const removed = op === 'delete' ? 0 : countLines(edit.old);
      out.push({
        type: 'file.edit',
        tool: step.name,
        category: 'write',
        path: rel,
        ok: step.ok,
        meta: { ...meta, op, added, removed },
        content: { kind: 'edit', tool: step.name, useId: step.id, edits: [edit], ok: step.ok },
        edit: { path: rel, added, removed },
      });
    }
  } else call.content = { kind: 'tool', tool: step.name, useId: step.id, input, output, ok: step.ok };
  if (!step.ok) {
    const signature = failureSignature('acp', { tool_name: step.name, tool_input: step.command ? { command: step.command } : step.input, error: step.output });
    out.push({
      type: 'tool.failed',
      tool: step.name,
      category,
      ok: false,
      meta: { ...meta, failure: 'error', sig: sigHash(signature.call + ':' + signature.error) },
    });
  }
  return out;
}

export interface AcpSessionInit {
  workspaceId: string;
  machineId: string;
  memberId?: string;
  target: AcpTarget;
  /** The ACP `sessionId` the agent returned. */
  nativeId: string;
  cwd: string;
  /** Set when the session runs in its own git worktree: recorded on the row, with the commit it started from. */
  worktree?: { path: string; branch: string; baseRef: string; baseSha: string };
  /** HEAD and the already-changed files of the folder at the start, for the Changes panel. A resumed session keeps the first record. */
  start?: { sha: string | null; dirty: string[] };
  mode?: string | null;
  model?: string | null;
  /** The agent the person picked (`claude`), when it differs from the target the session is recorded under (`claude-code`). */
  agentId?: string;
  /** `side` for a read-only helper chat, `child` for a session an agent started for another; `main` (default) otherwise. */
  kind?: 'main' | 'side' | 'child';
  /** The session a side chat or a child belongs to. Required with `kind: 'side'` or `'child'`. */
  parentSessionId?: string;
  /** Parents above a child session (1 for a child of a main session). Ignored for the other kinds. */
  depth?: number;
  /** Use this id for the new session row. The agent's MCP server is told the id before the agent starts, so it can find its session. */
  id?: string;
  /** Role id the session was started with (team mode). */
  teamRole?: string | null;
  /** Team position of the session (`chief` | `director` | `specialist`). */
  teamPosition?: string | null;
  /** Epoch ms, for tests. */
  now?: number;
}

export interface AcpJoinInit {
  /** The ACC session to join: its first agent started it. */
  sessionId: string;
  target: AcpTarget;
  agentId?: string;
  /** The ACP `sessionId` the joining agent returned. */
  nativeId: string;
  cwd: string;
  model?: string | null;
  /** Epoch ms, for tests. */
  now?: number;
}

/**
 * Writes one ACP session as it happens. One recorder per session, one open database handle for its lifetime (SQLite is
 * synchronous, so calls never interleave). Every method is its own transaction.
 */
export class AcpRecorder {
  private seq = 0;
  private turn = 0;
  private openTurn = false;
  private readonly started = new Map<string, { eventId: string; seq: number }>();
  /** The last partial text of an open reply or thought, so an ended turn can still store it. */
  private readonly lastText = new Map<'reply' | 'thought', string>();

  private constructor(
    readonly db: AccDatabase,
    readonly accHome: string,
    readonly id: string,
    readonly cwd: string,
    readonly target: string,
    readonly nativeId: string,
    private readonly startedAt: string,
    /** The agent this recorder writes for. The first agent of a session and the ones that join each have their own recorder. */
    readonly agentId: string = target,
    /** True for a recorder that joined a session another agent started: it never ends the session. */
    readonly joined = false,
    private model: string | null = null
  ) {}

  static start(db: AccDatabase, accHome: string, init: AcpSessionInit): AcpRecorder {
    const now = init.now ?? Date.now();
    const iso = new Date(now).toISOString();
    const sqlite = db.$sqlite;
    // One transaction: a hook may have created the row for this native id before ACP got here, and the unique index
    // (target_id, machine_id, native_id) allows only one. Reuse that row and take it over as an ACP session.
    sqlite.exec('BEGIN IMMEDIATE');
    try {
      const existing = sqlite
        .prepare('SELECT id, started_at AS startedAt FROM agent_sessions WHERE target_id = ? AND machine_id = ? AND native_id = ?')
        .get(init.target, init.machineId, init.nativeId) as { id: string; startedAt: string } | undefined;
      let recorder: AcpRecorder;
      let needsStart = true;
      if (existing) {
        sqlite
          .prepare(
            `UPDATE agent_sessions SET source = ?, origin_path = COALESCE(origin_path, ?), workspace_id = COALESCE(NULLIF(workspace_id, ''), ?),
               mode = COALESCE(mode, ?), model = COALESCE(model, ?), status = 'running', ended_at = NULL, end_reason = NULL,
               last_event_at = MAX(last_event_at, ?) WHERE id = ?`
          )
          .run(ACP_SOURCE, init.cwd, init.workspaceId, init.mode ?? null, init.model ?? null, iso, existing.id);
        recorder = new AcpRecorder(
          db,
          accHome,
          existing.id,
          init.cwd,
          init.target,
          init.nativeId,
          existing.startedAt,
          init.agentId ?? init.target,
          false,
          init.model ?? null
        );
        recorder.seq = (sqlite.prepare('SELECT COALESCE(MAX(seq), 0) AS m FROM agent_events WHERE session_id = ?').get(existing.id) as { m: number }).m;
        recorder.turn = (
          sqlite.prepare("SELECT COUNT(*) AS n FROM agent_events WHERE session_id = ? AND type = 'turn.start'").get(existing.id) as { n: number }
        ).n;
        needsStart = !sqlite.prepare("SELECT 1 AS hit FROM agent_events WHERE session_id = ? AND type = 'session.start' LIMIT 1").get(existing.id);
      } else {
        const id = init.id ?? ulid(now);
        if (init.kind === 'side' && !init.parentSessionId) throw new Error('A side chat needs the session it belongs to');
        if (init.kind === 'child' && !init.parentSessionId) throw new Error('A child session needs the session it belongs to');
        sqlite
          .prepare(
            `INSERT INTO agent_sessions (id, target_id, native_id, inferred, surface, workspace_id, machine_id, member_id, mode, model, started_at, last_event_at, status, source, origin_path, kind, parent_session_id, depth, team_role, team_position)
             VALUES (?, ?, ?, 0, 'cli', ?, ?, ?, ?, ?, ?, ?, 'running', ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            id,
            init.target,
            init.nativeId,
            init.workspaceId,
            init.machineId,
            init.memberId ?? 'me',
            init.mode ?? null,
            init.model ?? null,
            iso,
            iso,
            ACP_SOURCE,
            init.cwd,
            init.kind ?? 'main',
            init.kind === 'side' || init.kind === 'child' ? (init.parentSessionId ?? null) : null,
            init.kind === 'child' ? Math.max(1, Math.floor(init.depth ?? 1)) : 0,
            init.teamRole ?? null,
            init.teamPosition ?? null
          );
        recorder = new AcpRecorder(db, accHome, id, init.cwd, init.target, init.nativeId, iso, init.agentId ?? init.target, false, init.model ?? null);
      }
      registerParticipant(db, {
        sessionId: recorder.id,
        agentId: recorder.agentId,
        model: init.model ?? null,
        hostSessionId: recorder.id,
        nativeId: init.nativeId,
        now,
      });
      if (init.worktree)
        sqlite
          .prepare("UPDATE agent_sessions SET worktree_path = ?, git_branch = ?, base_ref = ?, base_sha = ?, worktree_state = 'active' WHERE id = ?")
          .run(init.worktree.path, init.worktree.branch, init.worktree.baseRef, init.worktree.baseSha, recorder.id);
      if (init.start && needsStart)
        sqlite
          .prepare('UPDATE agent_sessions SET start_sha = ?, start_dirty_json = ? WHERE id = ?')
          .run(init.start.sha, JSON.stringify(init.start.dirty.slice(0, 5000)), recorder.id);
      sqlite.exec('COMMIT');
      // `write` opens its own transaction, so the first event goes in after the row work is committed.
      if (needsStart) recorder.write([{ type: 'session.start' }], now);
      return recorder;
    } catch (error) {
      if (sqlite.isTransaction) sqlite.exec('ROLLBACK');
      throw error;
    }
  }

  /**
   * Reopen a session that ended when the server stopped, to go on with it after `session/load`. The row becomes `idle` again,
   * new events continue after the last `seq`, and new turns continue the numbering. Null when the row is not a resumable ACP session.
   */
  static resume(db: AccDatabase, accHome: string, id: string, now = Date.now()): AcpRecorder | null {
    const row = db.$sqlite
      .prepare(
        "SELECT id, target_id AS target, native_id AS nativeId, origin_path AS cwd, started_at AS startedAt, end_reason AS endReason FROM agent_sessions WHERE id = ? AND source = ? AND kind = 'main'"
      )
      .get(id, ACP_SOURCE) as
      { id: string; target: string; nativeId: string | null; cwd: string | null; startedAt: string; endReason: string | null } | undefined;
    if (!row || !row.nativeId || !row.cwd || row.endReason !== RESUMABLE_END) return null;
    const seq = (db.$sqlite.prepare('SELECT COALESCE(MAX(seq), 0) AS m FROM agent_events WHERE session_id = ?').get(id) as { m: number }).m;
    const turns = (db.$sqlite.prepare("SELECT COUNT(*) AS n FROM agent_events WHERE session_id = ? AND type = 'turn.start'").get(id) as { n: number }).n;
    db.$sqlite
      .prepare("UPDATE agent_sessions SET status = 'idle', ended_at = NULL, end_reason = NULL, last_event_at = MAX(last_event_at, ?) WHERE id = ?")
      .run(new Date(now).toISOString(), id);
    const mine = db.$sqlite
      .prepare('SELECT agent_id AS agentId, model FROM session_participants WHERE session_id = ? AND native_id = ?')
      .get(id, row.nativeId) as { agentId: string; model: string | null } | undefined;
    const recorder = new AcpRecorder(
      db,
      accHome,
      row.id,
      row.cwd,
      row.target,
      row.nativeId,
      row.startedAt,
      mine?.agentId ?? row.target,
      false,
      mine?.model ?? null
    );
    recorder.seq = seq;
    recorder.turn = turns;
    registerParticipant(db, { sessionId: row.id, agentId: recorder.agentId, model: mine?.model ?? null, hostSessionId: row.id, nativeId: row.nativeId, now });
    return recorder;
  }

  /**
   * Another agent joins a session that is already running. It writes to the same rows as the first agent (one `seq` line, one turn
   * count), stamps its own `agent_id` on them and never ends the session. An agent that took part before and comes back with a new
   * ACP session has seen nothing of what happened in between, so its `last_turn_seq` goes back to 0.
   */
  static join(db: AccDatabase, accHome: string, init: AcpJoinInit): AcpRecorder {
    const now = init.now ?? Date.now();
    const row = db.$sqlite.prepare('SELECT id, started_at AS startedAt FROM agent_sessions WHERE id = ? AND source = ?').get(init.sessionId, ACP_SOURCE) as
      { id: string; startedAt: string } | undefined;
    if (!row) throw new Error(`The session ${init.sessionId} does not exist, so ${init.agentId ?? init.target} cannot join it`);
    const agentId = init.agentId ?? init.target;
    registerParticipant(db, { sessionId: row.id, agentId, model: init.model ?? null, hostSessionId: row.id, nativeId: init.nativeId, now });
    const recorder = new AcpRecorder(db, accHome, row.id, init.cwd, init.target, init.nativeId, row.startedAt, agentId, true, init.model ?? null);
    recorder.seq = (db.$sqlite.prepare('SELECT COALESCE(MAX(seq), 0) AS m FROM agent_events WHERE session_id = ?').get(row.id) as { m: number }).m;
    return recorder;
  }

  /**
   * Open a side chat that ended (its host stopped, often for being idle) again with a new agent session. The row keeps its
   * thread; it points at the new agent session id and is `idle` again. Null when the row is not a side chat.
   */
  static reuse(db: AccDatabase, accHome: string, id: string, nativeId: string, now = Date.now()): AcpRecorder | null {
    const row = db.$sqlite
      .prepare("SELECT id, target_id AS target, origin_path AS cwd, started_at AS startedAt FROM agent_sessions WHERE id = ? AND source = ? AND kind = 'side'")
      .get(id, ACP_SOURCE) as { id: string; target: string; cwd: string | null; startedAt: string } | undefined;
    if (!row || !row.cwd) return null;
    const seq = (db.$sqlite.prepare('SELECT COALESCE(MAX(seq), 0) AS m FROM agent_events WHERE session_id = ?').get(id) as { m: number }).m;
    const turns = (db.$sqlite.prepare("SELECT COUNT(*) AS n FROM agent_events WHERE session_id = ? AND type = 'turn.start'").get(id) as { n: number }).n;
    db.$sqlite
      .prepare(
        "UPDATE agent_sessions SET native_id = ?, status = 'idle', ended_at = NULL, end_reason = NULL, last_event_at = MAX(last_event_at, ?) WHERE id = ?"
      )
      .run(nativeId, new Date(now).toISOString(), id);
    const recorder = new AcpRecorder(db, accHome, row.id, row.cwd, row.target, nativeId, row.startedAt);
    recorder.seq = seq;
    recorder.turn = turns;
    return recorder;
  }

  /** Turn key of the prompt in progress, `a1`, `a2` ... */
  get turnKey(): string {
    return `a${this.turn}`;
  }

  get turnOpen(): boolean {
    return this.openTurn;
  }

  /**
   * The user sent a prompt: opens a turn. The turn number counts every turn of the session, whichever agent ran it. `handoff` is
   * the size in bytes of the handoff block sent to the agent with this prompt (the block itself is not stored).
   */
  prompt(text: string, now = Date.now(), extra: { handoff?: number; readOnly?: boolean } = {}): void {
    if (this.openTurn) this.stop('end_turn', now);
    this.turn = this.turnsInSession() + 1;
    this.openTurn = true;
    openTurnsOf(this.id).add(this);
    this.write(
      [
        {
          type: 'turn.start',
          meta: {
            turn: this.turnKey,
            agent: this.agentId,
            ...(this.model ? { model: this.model } : {}),
            ...(extra.handoff ? { handoff: extra.handoff } : {}),
            ...(extra.readOnly ? { readOnly: true } : {}),
          },
          content: { kind: 'prompt', text: clean(text) },
        },
      ],
      now,
      { status: 'running', turns: 1, title: text }
    );
    markParticipantSeen(this.db, this.id, this.agentId, this.seq);
  }

  /**
   * The agent's `usage_update`: how full the context window is and, when the agent reports one, the running cost of the
   * session. The context fill raises the session's peak (percent of `size`); the cost replaces the stored one (it is a running
   * total). A cost that is not a finite, non-negative number with a currency code is ignored, never stored as zero.
   */
  usage(update: { used: number; size: number; cost?: { amount: number; currency: string } | null }): void {
    const sqlite = this.db.$sqlite;
    if (Number.isFinite(update.used) && Number.isFinite(update.size) && update.size > 0 && update.used >= 0) {
      const pct = Math.min(100, Math.round((update.used / update.size) * 100));
      sqlite.prepare('UPDATE agent_sessions SET context_peak_pct = MAX(COALESCE(context_peak_pct, 0), ?) WHERE id = ?').run(pct, this.id);
    }
    const cost = update.cost;
    if (cost && Number.isFinite(cost.amount) && cost.amount >= 0 && typeof cost.currency === 'string' && cost.currency.trim() !== '')
      sqlite.prepare('UPDATE agent_sessions SET cost_amount = ?, cost_currency = ? WHERE id = ?').run(cost.amount, cost.currency.trim().toUpperCase(), this.id);
  }

  /** The model this agent answers with from now on. */
  setModel(model: string | null): void {
    this.model = model;
    this.db.$sqlite.prepare('UPDATE session_participants SET model = ? WHERE session_id = ? AND agent_id = ?').run(model, this.id, this.agentId);
  }

  private turnsInSession(): number {
    return (this.db.$sqlite.prepare("SELECT COUNT(*) AS n FROM agent_events WHERE session_id = ? AND type = 'turn.start'").get(this.id) as { n: number }).n;
  }

  /** True when another agent of this session has a turn open. */
  private othersWorking(): boolean {
    for (const other of OPEN_TURNS.get(this.id) ?? []) if (other !== this) return true;
    return false;
  }

  reply(text: string, now = Date.now()): void {
    this.message('reply', text, now);
  }

  thought(text: string, now = Date.now()): void {
    this.message('thought', text, now);
  }

  /**
   * The reply or thought text so far, while the agent still streams it. The first call writes the event; later calls update it in
   * place (its `partial` meta grows), so a viewer of the live stream sees the text grow. The final `reply()` / `thought()` closes the
   * event and stores the content once, so the content file does not grow with every chunk.
   */
  partial(kind: 'reply' | 'thought', text: string, now = Date.now()): void {
    if (!text.trim()) return;
    const key = `stream:${kind}`;
    const open = this.started.get(key);
    const meta = { turn: this.turnKey, streaming: true, partial: clean(text) };
    const type = kind === 'reply' ? 'agent.reply' : 'agent.thought';
    this.lastText.set(kind, text);
    this.write([open ? { type, meta, update: { id: open.eventId, seq: open.seq } } : { type, meta, register: key }], now);
  }

  private message(kind: 'reply' | 'thought', text: string, now: number): void {
    const key = `stream:${kind}`;
    const open = this.started.get(key);
    this.started.delete(key);
    this.lastText.delete(kind);
    if (!text.trim()) {
      // The row a partial opened must not stay open.
      if (open)
        this.write(
          [{ type: kind === 'reply' ? 'agent.reply' : 'agent.thought', meta: { turn: this.turnKey }, update: { id: open.eventId, seq: open.seq } }],
          now
        );
      return;
    }
    const item: Pending = {
      type: kind === 'reply' ? 'agent.reply' : 'agent.thought',
      meta: { turn: this.turnKey },
      content: { kind, text: clean(text) },
      ...(open ? { update: { id: open.eventId, seq: open.seq } } : {}),
    };
    this.write([item], now);
  }

  /** Closes the reply and thought events that are still open (the turn ended or the agent died before the final text arrived). */
  private closeStreams(now: number): void {
    for (const kind of ['thought', 'reply'] as const) {
      if (this.started.has(`stream:${kind}`)) this.message(kind, this.lastText.get(kind) ?? '', now);
    }
  }

  /** A tool call began: show it as running. `tool()` with the same id updates this row when the call ends. */
  toolStart(step: Pick<AcpToolStep, 'id' | 'name' | 'kind'>, now = Date.now()): void {
    if (this.started.has(step.id)) return;
    const category = CATEGORY[step.kind] ?? 'other';
    this.write([{ type: 'tool.call', tool: step.name, category, meta: { turn: this.turnKey, useId: step.id, running: true }, register: step.id }], now);
  }

  /** A tool call ended. Updates its running row when there is one; the shell and file rows of the call are new events. */
  tool(step: AcpToolStep, now = Date.now()): void {
    const items = toolPending(step, this.cwd, this.turnKey);
    const open = this.started.get(step.id);
    if (open && items[0]?.type === 'tool.call') {
      items[0].update = { id: open.eventId, seq: open.seq };
      this.started.delete(step.id);
    }
    this.write(items, now);
  }

  /** Only counts and hashes leave the host for the watchdog. */
  scopeDirty(paths: string[], now = Date.now()): void {
    this.write(
      [
        {
          type: 'scope.dirty',
          meta: { turn: this.turnKey, pathCount: paths.length, pathHashes: paths.slice(0, 100).map((file) => contentHash(file).slice(0, 16)) },
        },
      ],
      now
    );
  }

  /** The agent finished the turn (`end_turn`, `cancelled`, `max_tokens` ...). The session waits for the next prompt. */
  stop(reason: string, now = Date.now()): void {
    this.closeStreams(now);
    if (!this.openTurn) return;
    this.openTurn = false;
    this.closeTurnRegistry();
    this.write([{ type: 'turn.stop', meta: { turn: this.turnKey, reason } }], now, { status: this.othersWorking() ? 'running' : 'idle' });
  }

  /** The setup step of a new worktree (`.acc/worktree.json`), shown in the timeline as a shell command with its output. */
  setup(command: string, output: string, ok: boolean, now = Date.now()): void {
    const useId = `setup-${this.id}`;
    this.write(
      [
        {
          type: 'shell.exec',
          tool: 'worktree setup',
          category: 'shell',
          ok,
          meta: { turn: this.turnKey, useId, program: firstShell(command, 'program+sub')?.program ?? 'setup' },
          content: { kind: 'shell', tool: 'worktree setup', useId, output: clean(output, OUTPUT_CAP), ok, command: clean(command) },
        },
      ],
      now
    );
  }

  /** The turn failed. Marks the session `error` until the next prompt. */
  error(message: string, now = Date.now()): void {
    this.closeStreams(now);
    this.openTurn = false;
    this.closeTurnRegistry();
    this.write([{ type: 'turn.error', meta: { turn: this.turnKey, failure: clean(message, 500) } }], now, {
      status: this.othersWorking() ? 'running' : 'error',
    });
  }

  /** The session is over (Stop, server shutdown, the agent process exited). */
  end(reason: string, now = Date.now(), status: 'ended' | 'error' = 'ended'): void {
    this.closeStreams(now);
    if (this.openTurn) {
      this.openTurn = false;
      this.write([{ type: 'turn.stop', meta: { turn: this.turnKey, reason } }], now);
    }
    this.closeTurnRegistry();
    this.db.$sqlite.prepare('UPDATE session_participants SET host_session_id = NULL WHERE session_id = ?').run(this.id);
    this.write([{ type: 'session.end', meta: { end: { reason } } }], now, { status, end: reason });
  }

  /**
   * A joined agent leaves (its process stopped or died) while the session goes on. Closes its open turn and marks it not running;
   * the session itself is not ended.
   */
  leave(reason: string, now = Date.now()): void {
    this.closeStreams(now);
    if (this.openTurn) {
      this.openTurn = false;
      this.closeTurnRegistry();
      this.write([{ type: 'turn.stop', meta: { turn: this.turnKey, reason } }], now, this.othersWorking() ? { status: 'running' } : { status: 'idle' });
    }
    this.closeTurnRegistry();
    this.db.$sqlite.prepare('UPDATE session_participants SET host_session_id = NULL WHERE session_id = ? AND agent_id = ?').run(this.id, this.agentId);
  }

  private closeTurnRegistry(): void {
    const set = OPEN_TURNS.get(this.id);
    set?.delete(this);
    if (set && set.size === 0) OPEN_TURNS.delete(this.id);
  }

  /** Touch the session so the live stream notices a change that has no event (the status moved to running again). */
  setStatus(status: 'running' | 'idle', now = Date.now()): void {
    this.db.$sqlite
      .prepare("UPDATE agent_sessions SET status = ?, last_event_at = MAX(last_event_at, ?) WHERE id = ? AND status NOT IN ('ended')")
      .run(status, new Date(now).toISOString(), this.id);
  }

  close(): void {
    this.db.$sqlite.close();
  }

  private write(items: Pending[], ts: number, change: { status?: string; turns?: number; title?: string; end?: string } = {}): void {
    const sqlite = this.db.$sqlite;
    const at = new Date(ts).toISOString();
    const insertEvent = sqlite.prepare(
      'INSERT INTO agent_events (id, session_id, seq, ts, type, native, tool, category, path, ok, duration_ms, meta_json, agent_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );
    const upsertFile = sqlite.prepare(
      `INSERT INTO agent_session_files (session_id, path, edits, added, removed, managed, locked, first_at, last_at) VALUES (?, ?, 1, ?, ?, 0, 0, ?, ?)
       ON CONFLICT (session_id, path) DO UPDATE SET edits = edits + 1, added = COALESCE(added, 0) + COALESCE(excluded.added, 0),
         removed = COALESCE(removed, 0) + COALESCE(excluded.removed, 0), first_at = MIN(first_at, excluded.first_at), last_at = MAX(last_at, excluded.last_at)`
    );
    const content: ContentItem[] = [];
    const counts = { toolCalls: 0, toolFailures: 0, fileEdits: 0 };
    const seqBefore = this.seq;
    const registered: { useId: string; eventId: string; seq: number }[] = [];
    sqlite.exec('BEGIN IMMEDIATE');
    let wrote = false;
    try {
      // Another recorder of the same session (an agent that joined) may have written since the last call: the database holds the line.
      this.seq = (sqlite.prepare('SELECT COALESCE(MAX(seq), 0) AS m FROM agent_events WHERE session_id = ?').get(this.id) as { m: number }).m;
      for (const item of items) {
        if (item.update) {
          sqlite
            .prepare('UPDATE agent_events SET tool = ?, category = ?, ok = ?, duration_ms = ?, meta_json = ? WHERE id = ?')
            .run(
              item.tool ?? null,
              item.category ?? null,
              item.ok === undefined ? null : item.ok ? 1 : 0,
              item.durationMs ?? null,
              item.meta && Object.keys(item.meta).length > 0 ? JSON.stringify(item.meta) : null,
              item.update.id
            );
          if (item.content) {
            const cid = `acp-${item.update.seq}`;
            const record: ContentRecord = { v: 1, cid, ts, target: this.target, surface: 'cli', native: 'acp', sessionKey: this.nativeId, ...item.content };
            content.push({ id: `${this.id}:${cid}`, record, stored: toStored(record, item.update.id) });
          }
          continue;
        }
        this.seq += 1;
        const eventId = ulid(ts);
        if (item.register) registered.push({ useId: item.register, eventId, seq: this.seq });
        insertEvent.run(
          eventId,
          this.id,
          this.seq,
          at,
          item.type,
          'acp',
          item.tool ?? null,
          item.category ?? null,
          item.path ?? null,
          item.ok === undefined ? null : item.ok ? 1 : 0,
          item.durationMs ?? null,
          item.meta && Object.keys(item.meta).length > 0 ? JSON.stringify(item.meta) : null,
          this.agentId
        );
        if (item.type === 'tool.call') counts.toolCalls += 1;
        else if (item.type === 'tool.failed') counts.toolFailures += 1;
        else if (item.type === 'file.edit') counts.fileEdits += 1;
        if (item.edit) upsertFile.run(this.id, item.edit.path, item.edit.added, item.edit.removed, at, at);
        if (item.content) {
          const cid = `acp-${this.seq}`;
          const record: ContentRecord = { v: 1, cid, ts, target: this.target, surface: 'cli', native: 'acp', sessionKey: this.nativeId, ...item.content };
          content.push({ id: `${this.id}:${cid}`, record, stored: toStored(record, eventId) });
        }
      }
      if (content.length > 0) {
        storeSessionContent(this.db, this.accHome, { id: this.id, started: this.startedAt }, content);
        wrote = true;
      }
      sqlite
        .prepare(
          `UPDATE agent_sessions SET last_event_at = MAX(last_event_at, ?), turns = turns + ?, tool_calls = tool_calls + ?, tool_failures = tool_failures + ?, file_edits = file_edits + ?,
             status = COALESCE(?, status), ended_at = COALESCE(?, ended_at), end_reason = COALESCE(?, end_reason), title = COALESCE(title, ?) WHERE id = ?`
        )
        .run(
          at,
          change.turns ?? 0,
          counts.toolCalls,
          counts.toolFailures,
          counts.fileEdits,
          change.status ?? null,
          change.end ? at : null,
          change.end ?? null,
          change.title ? clean(change.title.replace(/\s+/g, ' ').trim(), 80) : null,
          this.id
        );
      sqlite.exec('COMMIT');
      for (const r of registered) this.started.set(r.useId, { eventId: r.eventId, seq: r.seq });
    } catch (error) {
      sqlite.exec('ROLLBACK');
      this.seq = seqBefore;
      if (wrote) rmSync(path.join(this.accHome, CONTENT_DIR, this.startedAt.slice(0, 7), this.id), { recursive: true, force: true });
      throw error;
    }
  }
}

/* ------------------------------------------------------------------------------------------------ permissions */

export type AcpDecision = 'allow_once' | 'allow_session' | 'reject';

export interface AcpPermissionOption {
  optionId: string;
  name: string;
  kind: string;
}

export interface AcpPermissionRow {
  id: string;
  sessionId: string;
  toolCallId: string;
  title: string;
  kind: string | null;
  detail: string | null;
  options: AcpPermissionOption[];
  status: 'pending' | 'allowed' | 'rejected' | 'cancelled';
  decision: AcpDecision | null;
  decidedBy: string | null;
  requestedAt: string;
  decidedAt: string | null;
  /** The agent that asked. Null for a session with one agent, or a card from before sessions had several. */
  agentId: string | null;
}

export interface NewAcpPermission {
  sessionId: string;
  toolCallId: string;
  title: string;
  kind?: string | null;
  detail?: string | null;
  options: AcpPermissionOption[];
  /** Set for a request the policy answered at once (read inside the folder, an earlier Always). */
  decided?: { decision: AcpDecision; by: string };
  /** The agent that asked, so a card in a session with several agents says whose it is. */
  agentId?: string | null;
  now?: number;
}

interface PermissionDbRow {
  id: string;
  session_id: string;
  tool_call_id: string;
  title: string;
  kind: string | null;
  detail: string | null;
  options_json: string;
  status: AcpPermissionRow['status'];
  decision: AcpDecision | null;
  decided_by: string | null;
  requested_at: string;
  decided_at: string | null;
  agent_id: string | null;
}

function toPermission(row: PermissionDbRow): AcpPermissionRow {
  let options: AcpPermissionOption[] = [];
  try {
    options = JSON.parse(row.options_json) as AcpPermissionOption[];
  } catch {
    // An unreadable options column leaves the card without buttons; Stop still works.
  }
  return {
    id: row.id,
    sessionId: row.session_id,
    toolCallId: row.tool_call_id,
    title: row.title,
    kind: row.kind,
    detail: row.detail,
    options,
    status: row.status,
    decision: row.decision,
    decidedBy: row.decided_by,
    requestedAt: row.requested_at,
    decidedAt: row.decided_at,
    agentId: row.agent_id ?? null,
  };
}

const statusOf = (decision: AcpDecision): 'allowed' | 'rejected' => (decision === 'reject' ? 'rejected' : 'allowed');

export function createAcpPermission(db: AccDatabase, input: NewAcpPermission): string {
  const now = input.now ?? Date.now();
  const id = ulid(now);
  const at = new Date(now).toISOString();
  db.$sqlite
    .prepare(
      `INSERT INTO acp_permissions (id, session_id, tool_call_id, title, kind, detail, options_json, status, decision, decided_by, requested_at, decided_at, agent_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      id,
      input.sessionId,
      input.toolCallId,
      clean(input.title, 300),
      input.kind ?? null,
      input.detail ? clean(input.detail, 500) : null,
      JSON.stringify(input.options),
      input.decided ? statusOf(input.decided.decision) : 'pending',
      input.decided?.decision ?? null,
      input.decided?.by ?? null,
      at,
      input.decided ? at : null,
      input.agentId ?? null
    );
  // The permission is a change the live stream should see: touch the session row.
  db.$sqlite.prepare('UPDATE agent_sessions SET last_event_at = MAX(last_event_at, ?) WHERE id = ?').run(at, input.sessionId);
  return id;
}

export function getAcpPermission(db: AccDatabase, id: string): AcpPermissionRow | null {
  const row = db.$sqlite.prepare('SELECT * FROM acp_permissions WHERE id = ?').get(id) as PermissionDbRow | undefined;
  return row ? toPermission(row) : null;
}

export function listAcpPermissions(
  db: AccDatabase,
  filter: { sessionId?: string; status?: AcpPermissionRow['status']; limit?: number } = {}
): AcpPermissionRow[] {
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (filter.sessionId) {
    where.push('session_id = ?');
    params.push(filter.sessionId);
  }
  if (filter.status) {
    where.push('status = ?');
    params.push(filter.status);
  }
  const sql = `SELECT * FROM acp_permissions ${where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY requested_at, id LIMIT ?`;
  return (db.$sqlite.prepare(sql).all(...params, filter.limit ?? 200) as unknown as PermissionDbRow[]).map(toPermission);
}

/** Number of requests waiting for an answer, over every ACP session. Drives the sidebar badge. */
export function pendingAcpPermissionCount(db: AccDatabase): number {
  return (db.$sqlite.prepare("SELECT COUNT(*) AS n FROM acp_permissions WHERE status = 'pending'").get() as { n: number }).n;
}

/** Answer a request. Returns false when it was already answered (or does not exist), so two tabs cannot both win. */
export function decideAcpPermission(db: AccDatabase, id: string, decision: AcpDecision, by: string, now = Date.now()): boolean {
  const at = new Date(now).toISOString();
  const result = db.$sqlite
    .prepare("UPDATE acp_permissions SET status = ?, decision = ?, decided_by = ?, decided_at = ? WHERE id = ? AND status = 'pending'")
    .run(statusOf(decision), decision, by, at, id);
  if (Number(result.changes) === 0) return false;
  db.$sqlite
    .prepare('UPDATE agent_sessions SET last_event_at = MAX(last_event_at, ?) WHERE id = (SELECT session_id FROM acp_permissions WHERE id = ?)')
    .run(at, id);
  return true;
}

/** Close one open request (nobody answered in time). False when it was already answered. */
export function cancelAcpPermission(db: AccDatabase, id: string, by: string, now = Date.now()): boolean {
  const result = db.$sqlite
    .prepare("UPDATE acp_permissions SET status = 'cancelled', decided_by = ?, decided_at = ? WHERE id = ? AND status = 'pending'")
    .run(by, new Date(now).toISOString(), id);
  return Number(result.changes) > 0;
}

/**
 * Close every open request of a session (it was stopped, or its agent process died). Returns how many. `agentId` limits it to the
 * cards one agent of a multi-agent session asked: another agent's open card stays open.
 */
export function cancelAcpPermissions(db: AccDatabase, sessionId: string, by: string, now = Date.now(), agentId?: string): number {
  const result = db.$sqlite
    .prepare(
      `UPDATE acp_permissions SET status = 'cancelled', decided_by = ?, decided_at = ? WHERE session_id = ? AND status = 'pending'${agentId ? ' AND (agent_id = ? OR agent_id IS NULL)' : ''}`
    )
    .run(by, new Date(now).toISOString(), sessionId, ...(agentId ? [agentId] : []));
  return Number(result.changes);
}

/** What the dashboard needs to resume an ACP session: null unless it ended because the server stopped. */
export function getResumableAcpSession(db: AccDatabase, id: string): { id: string; agent: string; workspaceId: string; cwd: string; nativeId: string } | null {
  const row = db.$sqlite
    .prepare(
      "SELECT id, target_id AS agent, workspace_id AS workspaceId, origin_path AS cwd, native_id AS nativeId FROM agent_sessions WHERE id = ? AND source = ? AND kind = 'main' AND end_reason = ? AND native_id IS NOT NULL AND origin_path IS NOT NULL"
    )
    .get(id, ACP_SOURCE, RESUMABLE_END) as { id: string; agent: string; workspaceId: string; cwd: string; nativeId: string } | undefined;
  return row ?? null;
}

/** A session row of `source = 'acp'` that is not ended: what the Agents page lists as running. */
export function listOpenAcpSessions(db: AccDatabase): { id: string; targetId: string; workspaceId: string; nativeId: string | null; status: string }[] {
  return db.$sqlite
    .prepare(
      'SELECT id, target_id AS targetId, workspace_id AS workspaceId, native_id AS nativeId, status FROM agent_sessions WHERE source = ? AND ended_at IS NULL ORDER BY started_at DESC'
    )
    .all(ACP_SOURCE) as { id: string; targetId: string; workspaceId: string; nativeId: string | null; status: string }[];
}

/**
 * The session an MCP server of an agent belongs to. The MCP entry gets the session folder in `ACC_SESSION_CWD`, and the newest
 * session that is still open in that folder is the one that started it.
 */
export function findOpenAcpSessionByCwd(db: AccDatabase, cwd: string): { id: string; workspaceId: string; cwd: string } | null {
  const row = db.$sqlite
    .prepare(
      'SELECT id, workspace_id AS workspaceId, origin_path AS cwd FROM agent_sessions WHERE source = ? AND ended_at IS NULL AND origin_path = ? ORDER BY last_event_at DESC LIMIT 1'
    )
    .get(ACP_SOURCE, cwd) as { id: string; workspaceId: string; cwd: string } | undefined;
  return row ?? null;
}

export type WorktreeState = 'active' | 'merged' | 'discarded' | 'kept';

export interface SessionWorktree {
  sessionId: string;
  workspaceId: string;
  agent: string;
  title: string | null;
  status: string;
  endedAt: string | null;
  path: string;
  branch: string | null;
  baseRef: string;
  baseSha: string;
  state: WorktreeState;
}

const WORKTREE_SELECT = `SELECT id AS sessionId, workspace_id AS workspaceId, target_id AS agent, title, status, ended_at AS endedAt,
  worktree_path AS path, git_branch AS branch, COALESCE(base_ref, '') AS baseRef, COALESCE(base_sha, '') AS baseSha, COALESCE(worktree_state, 'active') AS state
  FROM agent_sessions WHERE source = 'acp' AND worktree_path IS NOT NULL`;

/** The worktree of one ACP session, or null when it runs in the checkout itself. */
export function getSessionWorktree(db: AccDatabase, sessionId: string): SessionWorktree | null {
  return (db.$sqlite.prepare(`${WORKTREE_SELECT} AND id = ?`).get(sessionId) as SessionWorktree | undefined) ?? null;
}

/** ACP sessions that have a worktree, newest first. `state` narrows to one state. */
export function listSessionWorktrees(db: AccDatabase, options: { workspaceId?: string; state?: WorktreeState } = {}): SessionWorktree[] {
  const where = [options.workspaceId ? 'AND workspace_id = @workspaceId' : '', options.state ? "AND COALESCE(worktree_state, 'active') = @state" : ''].join(
    ' '
  );
  return db.$sqlite.prepare(`${WORKTREE_SELECT} ${where} ORDER BY last_event_at DESC`).all({
    ...(options.workspaceId ? { workspaceId: options.workspaceId } : {}),
    ...(options.state ? { state: options.state } : {}),
  }) as unknown as SessionWorktree[];
}

/** Record what the person decided about a worktree. False when the session has none. */
export function setWorktreeState(db: AccDatabase, sessionId: string, state: WorktreeState): boolean {
  return db.$sqlite.prepare('UPDATE agent_sessions SET worktree_state = ? WHERE id = ? AND worktree_path IS NOT NULL').run(state, sessionId).changes > 0;
}

/** What the Changes panel needs to know about a session's folder. Null when it is not an ACP session. */
export interface SessionChangeContext {
  sessionId: string;
  workspaceId: string;
  /** The folder the agent works in: the worktree, or the checkout. */
  cwd: string;
  worktreePath: string | null;
  baseSha: string | null;
  startSha: string | null;
  /** Paths that already had uncommitted changes when the session started. Null when it was not recorded. */
  startDirty: string[] | null;
  status: string;
}

export function getSessionChangeContext(db: AccDatabase, sessionId: string): SessionChangeContext | null {
  const row = db.$sqlite
    .prepare(
      `SELECT id, workspace_id AS workspaceId, origin_path AS originPath, worktree_path AS worktreePath, base_sha AS baseSha, start_sha AS startSha,
         start_dirty_json AS startDirtyJson, status FROM agent_sessions WHERE id = ? AND source = 'acp'`
    )
    .get(sessionId) as
    | {
        id: string;
        workspaceId: string;
        originPath: string | null;
        worktreePath: string | null;
        baseSha: string | null;
        startSha: string | null;
        startDirtyJson: string | null;
        status: string;
      }
    | undefined;
  const cwd = row?.worktreePath ?? row?.originPath ?? null;
  if (!row || !cwd) return null;
  let startDirty: string[] | null = null;
  try {
    const parsed: unknown = row.startDirtyJson ? JSON.parse(row.startDirtyJson) : null;
    if (Array.isArray(parsed)) startDirty = parsed.filter((item): item is string => typeof item === 'string');
  } catch {
    startDirty = null;
  }
  return {
    sessionId: row.id,
    workspaceId: row.workspaceId,
    cwd,
    worktreePath: row.worktreePath,
    baseSha: row.baseSha || null,
    startSha: row.startSha || null,
    startDirty,
    status: row.status,
  };
}

/** One file edit the agent made, as recorded: where in the event log and in which turn (1-based; null before any prompt). */
export interface SessionFileEdit {
  path: string;
  seq: number;
  turn: number | null;
}

/**
 * Give each edit the number of the turn it happened in: how many `turn.start` events came before it. Pure. An edit that comes
 * before every prompt has no turn (null).
 */
export function attributeEdits(edits: { path: string; seq: number }[], turnStarts: number[]): SessionFileEdit[] {
  const starts = [...turnStarts].sort((a, b) => a - b);
  return edits.map((edit) => {
    let turn = 0;
    while (turn < starts.length && starts[turn]! < edit.seq) turn += 1;
    return { path: edit.path, seq: edit.seq, turn: turn > 0 ? turn : null };
  });
}

/** Every `file.edit` event of a session with its turn, oldest first. */
export function listSessionFileEdits(db: AccDatabase, sessionId: string): SessionFileEdit[] {
  const edits = db.$sqlite
    .prepare("SELECT path, seq FROM agent_events WHERE session_id = ? AND type = 'file.edit' AND path IS NOT NULL ORDER BY seq")
    .all(sessionId) as { path: string; seq: number }[];
  const starts = (
    db.$sqlite.prepare("SELECT seq FROM agent_events WHERE session_id = ? AND type = 'turn.start' ORDER BY seq").all(sessionId) as { seq: number }[]
  ).map((row) => row.seq);
  return attributeEdits(edits, starts);
}

/** Number of turns of a session (`turn.start` events), for the "last turn" filter. */
export function countSessionTurns(db: AccDatabase, sessionId: string): number {
  return (db.$sqlite.prepare("SELECT COUNT(*) AS n FROM agent_events WHERE session_id = ? AND type = 'turn.start'").get(sessionId) as { n: number }).n;
}
