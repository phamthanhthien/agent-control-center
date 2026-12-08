import { homedir } from 'node:os';
import path from 'node:path';
import { isAgentId } from '@acc/acp/agents';
import {
  MAX_CHILD_DEPTH,
  MAX_LIVE_CHILDREN,
  RESULT_MAX_BYTES,
  cancelAcpPermission,
  cancelSessionRequest,
  capBytes,
  childResult,
  closeDatabase,
  countLiveChildren,
  createAcpPermission,
  createSessionRequest,
  findOpenAcpSessionByCwd,
  getAcpPermission,
  getChildSession,
  getSessionRequest,
  listChildSessions,
  openDatabase,
  readBrokerBeat,
  type AccDatabase,
  type ChildItem,
  type SessionRequest,
} from '@acc/db';

/*
 * `start_session`, `send_to_session`, `get_session_result` and `list_child_sessions`: an agent hands a sub-task to another agent
 * and reads the answer. This MCP server runs in the agent's own process and cannot start agents. It reads the state from acc.db,
 * and for the two actions it leaves a row in `session_requests` that the dashboard answers (`ChildBroker` in @acc/acp), after the
 * person allowed the card this file opens.
 *
 * The session that calls is found from `ACC_SESSION_ID`, which the dashboard puts in the MCP entry of every session it starts.
 * A session from before that (or `acc run`) falls back to `ACC_SESSION_CWD`, like `run_command`.
 */

export interface ChildToolEnv {
  accHome: string;
  /** The session this MCP server belongs to (`ACC_SESSION_ID`). */
  sessionId: string | undefined;
  /** Folder of that session (`ACC_SESSION_CWD`), the fallback when there is no id. */
  sessionCwd: string | undefined;
  /** The card the person answered \"always allow\" to, so later starts of this connection need no new card. */
  remembered: { cardId: string | null };
  /** How long a card waits for an answer before it is closed. */
  approvalMs: number;
  pollMs: number;
  /** How long the dashboard has to take a request up before the call gives up. */
  pickupMs: number;
  /** How long a started child may take to open (a worktree, an agent process) before the call answers without it. */
  openMs: number;
}

export function childToolEnv(): ChildToolEnv {
  const accHome = process.env.ACC_HOME ?? path.join(homedir(), '.acc');
  return {
    accHome,
    sessionId: process.env.ACC_SESSION_ID,
    sessionCwd: process.env.ACC_SESSION_CWD,
    remembered: { cardId: null },
    approvalMs: 5 * 60_000,
    pollMs: 300,
    pickupMs: 10_000,
    openMs: 120_000,
  };
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const BUSY = /database is locked|SQLITE_BUSY/i;

/**
 * Open acc.db for one read or write. The dashboard and other agents write to it at the same time, and opening it can briefly
 * fail with "database is locked" even after the busy timeout, so a few more tries are made before the error reaches the agent.
 */
function withDb<T>(env: ChildToolEnv, fn: (db: AccDatabase) => T): T {
  for (let attempt = 0; ; attempt += 1) {
    let db: AccDatabase | null = null;
    try {
      db = openDatabase(path.join(env.accHome, 'acc.db'));
      return fn(db);
    } catch (error) {
      if (attempt >= 5 || !BUSY.test(error instanceof Error ? error.message : String(error))) throw error;
    } finally {
      if (db) closeDatabase(db);
    }
    // Synchronous on purpose: callers are not async here. Atomics.wait parks the thread without spinning.
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100 * (attempt + 1));
  }
}

interface Caller {
  id: string;
  cwd: string;
  depth: number;
}

const NOT_IN_SESSION = 'Child sessions work in a session started from the ACC Agents page. This MCP server was not started by one.';

function callerOf(env: ChildToolEnv): Caller | { error: string } {
  if (!env.sessionId && !env.sessionCwd) return { error: NOT_IN_SESSION };
  const found = withDb(env, (db) => {
    if (env.sessionId) {
      const row = db.$sqlite
        .prepare("SELECT id, origin_path AS cwd, depth FROM agent_sessions WHERE id = ? AND source = 'acp' AND ended_at IS NULL")
        .get(env.sessionId) as { id: string; cwd: string | null; depth: number } | undefined;
      return row ? { id: row.id, cwd: row.cwd ?? '', depth: row.depth } : null;
    }
    const open = findOpenAcpSessionByCwd(db, env.sessionCwd as string);
    if (!open) return null;
    const row = db.$sqlite.prepare('SELECT depth FROM agent_sessions WHERE id = ?').get(open.id) as { depth: number } | undefined;
    return { id: open.id, cwd: open.cwd, depth: row?.depth ?? 0 };
  });
  return found ?? { error: 'There is no open session of the ACC Agents page for this agent, so it cannot start or read child sessions.' };
}

const NO_DASHBOARD =
  'No ACC dashboard is running, so child sessions are not available. They work in sessions started from the Agents page of the dashboard, not in `acc run`.';

/* ------------------------------------------------------------------------------------------------ the approval card */

type Verdict = { verdict: 'allowed'; cardId: string } | { verdict: 'rejected' } | { verdict: 'not-answered' };

/** Open the card for one `start_session` and wait for the person. \"Always allow in this session\" is remembered by this connection. */
async function approve(env: ChildToolEnv, sessionId: string, title: string, detail: string): Promise<Verdict> {
  const remembered = env.remembered.cardId;
  if (remembered) {
    const card = withDb(env, (db) => getAcpPermission(db, remembered));
    if (card && card.status === 'allowed') return { verdict: 'allowed', cardId: card.id };
    env.remembered.cardId = null;
  }
  const cardId = withDb(env, (db) =>
    createAcpPermission(db, {
      sessionId,
      toolCallId: `child:${Date.now()}`,
      title,
      kind: 'delegate',
      detail,
      options: [
        { optionId: 'allow_once', name: 'Allow once', kind: 'allow_once' },
        { optionId: 'allow_always', name: 'Always allow in this session', kind: 'allow_always' },
        { optionId: 'reject', name: 'Reject', kind: 'reject_once' },
      ],
    })
  );
  const end = Date.now() + env.approvalMs;
  while (Date.now() < end) {
    const card = withDb(env, (db) => getAcpPermission(db, cardId));
    if (!card) return { verdict: 'rejected' };
    if (card.status === 'allowed') {
      if (card.decision === 'allow_session') env.remembered.cardId = card.id;
      return { verdict: 'allowed', cardId: card.id };
    }
    if (card.status === 'rejected' || card.status === 'cancelled') return { verdict: 'rejected' };
    await sleep(env.pollMs);
  }
  withDb(env, (db) => cancelAcpPermission(db, cardId, 'timeout'));
  return { verdict: 'not-answered' };
}

/** Wait until the dashboard has answered a request. Gives up when nobody takes it, or when it takes too long to open. */
async function awaitAnswer(env: ChildToolEnv, requestId: string): Promise<SessionRequest | { error: string }> {
  const startedAt = Date.now();
  for (;;) {
    const request = withDb(env, (db) => getSessionRequest(db, requestId));
    if (!request) return { error: 'The request disappeared' };
    if (request.status === 'done') return request;
    if (request.status === 'error' || request.status === 'cancelled') {
      const error = typeof request.result?.error === 'string' ? request.result.error : 'The request was refused';
      return { error };
    }
    const waited = Date.now() - startedAt;
    if (request.status === 'queued' && waited > env.pickupMs) {
      withDb(env, (db) => cancelSessionRequest(db, requestId));
      return { error: NO_DASHBOARD };
    }
    if (waited > env.openMs) return { error: 'The dashboard is still starting it. Call list_child_sessions in a moment to see whether it opened.' };
    await sleep(Math.min(env.pollMs, 100));
  }
}

/* ------------------------------------------------------------------------------------------------ the four tools */

const MAX_PROMPT = 8000;

async function startSessionToolUnsafe(
  args: { agent?: unknown; prompt?: unknown; workspace?: unknown; readonly?: unknown },
  env: ChildToolEnv
): Promise<unknown> {
  const caller = callerOf(env);
  if ('error' in caller) return caller;
  const agent = typeof args.agent === 'string' ? args.agent.trim().toLowerCase() : '';
  const prompt = typeof args.prompt === 'string' ? args.prompt.trim() : '';
  const workspace = args.workspace === 'worktree' ? 'worktree' : args.workspace === undefined || args.workspace === 'shared' ? 'shared' : null;
  const readonly = args.readonly === true;
  if (!isAgentId(agent))
    return { error: `Unknown agent "${agent}". Use the id of an agent that is switched on in ACC (for example kiro, cursor, claude or codex).` };
  if (!prompt) return { error: 'Give the child a prompt: what it should do and what to report back.' };
  if (prompt.length > MAX_PROMPT) return { error: `The prompt is too long (${prompt.length} characters, the most is ${MAX_PROMPT}).` };
  if (!workspace) return { error: 'workspace is "shared" (the folder of this session) or "worktree" (its own git worktree).' };

  // Refused before the person is asked: a card for something that cannot start only gets in the way.
  const depth = caller.depth + 1;
  if (depth > MAX_CHILD_DEPTH)
    return { error: `Too deep: a child session may be at most ${MAX_CHILD_DEPTH} levels below a main session, and this one is at level ${caller.depth}.` };
  const live = withDb(env, (db) => countLiveChildren(db, caller.id));
  if (live >= MAX_LIVE_CHILDREN)
    return {
      error: `This session already has ${live} live children (the most is ${MAX_LIVE_CHILDREN}). Read a result with get_session_result and wait for one to finish, or ask the person to stop one.`,
    };
  const beat = withDb(env, (db) => readBrokerBeat(db));
  if (!beat) return { error: NO_DASHBOARD };
  if (beat.liveHosts >= beat.maxHosts)
    return { error: `ACC already runs ${beat.liveHosts} agents (the most is ${beat.maxHosts}). Try again when one has stopped.` };

  const summary = `${agent} · ${workspace === 'worktree' ? 'own worktree' : 'this folder'} · ${readonly ? 'read-only' : 'may change files'}`;
  const verdict = await approve(env, caller.id, 'Start a child session', `${summary}: ${prompt.replace(/\s+/g, ' ').slice(0, 300)}`);
  if (verdict.verdict === 'rejected')
    return { status: 'rejected', message: 'The person rejected starting this child session. Do not try again unless they ask.' };
  if (verdict.verdict === 'not-answered')
    return { status: 'not-answered', message: 'Nobody answered the approval card in time, so nothing started. Ask the person to approve it, then call again.' };

  const requestId = withDb(env, (db) =>
    createSessionRequest(db, { kind: 'start', parentId: caller.id, permissionId: verdict.cardId, payload: { agent, prompt, workspace, readonly } })
  );
  const answered = await awaitAnswer(env, requestId);
  if ('error' in answered) return answered;
  return { ...answered.result, status: answered.result?.status ?? 'started', note: 'Started. Read the answer with get_session_result.' };
}

/** A child of the caller, or an error text. Only direct children: an agent does not reach into a branch it did not start. */
function ownChild(env: ChildToolEnv, caller: Caller, id: unknown): ChildItem | { error: string } {
  const childId = typeof id === 'string' ? id.trim() : '';
  if (!childId) return { error: 'Pass the id of a child session (list_child_sessions lists them).' };
  const child = withDb(env, (db) => getChildSession(db, childId));
  if (!child || child.parentId !== caller.id) return { error: `"${childId}" is not a child of this session.` };
  return child;
}

async function sendToSessionToolUnsafe(args: { id?: unknown; text?: unknown }, env: ChildToolEnv): Promise<unknown> {
  const caller = callerOf(env);
  if ('error' in caller) return caller;
  const child = ownChild(env, caller, args.id);
  if ('error' in child) return child;
  const text = typeof args.text === 'string' ? args.text.trim() : '';
  if (!text) return { error: 'Write the message to send.' };
  if (text.length > MAX_PROMPT) return { error: `The message is too long (${text.length} characters, the most is ${MAX_PROMPT}).` };
  if (!child.live) return { error: 'That child has ended, so it cannot take a message. Its result can still be read with get_session_result.' };
  if (!withDb(env, (db) => readBrokerBeat(db))) return { error: NO_DASHBOARD };
  const requestId = withDb(env, (db) => createSessionRequest(db, { kind: 'send', parentId: caller.id, targetId: child.id, payload: { text } }));
  const answered = await awaitAnswer(env, requestId);
  if ('error' in answered) return answered;
  return { id: child.id, status: 'sent', ...(answered.result?.queued ? { queued: true } : {}) };
}

const FINISHED = new Set(['idle', 'ended', 'failed']);

function describeChild(env: ChildToolEnv, child: ChildItem, withResult: boolean): Record<string, unknown> {
  const base = {
    id: child.id,
    agent: child.agent,
    status: child.status,
    depth: child.depth,
    workspace: child.worktreePath ? 'worktree' : 'shared',
    readonly: child.readonly,
    live: child.live,
    title: child.title,
  };
  if (!withResult) return base;
  const result = withDb(env, (db) => childResult(db, env.accHome, child.id));
  const done = FINISHED.has(child.status);
  return {
    ...base,
    done,
    result: capBytes(result.text, RESULT_MAX_BYTES),
    files: result.files.map((file) => file.path).slice(0, 40),
    ...(result.truncated ? { truncated: true } : {}),
    ...(child.worktreePath && child.branch
      ? {
          worktree: {
            branch: child.branch,
            path: child.worktreePath,
            baseRef: child.baseRef,
            state: child.worktreeState,
            ...(done && result.files.length > 0 && child.worktreeState === 'active'
              ? {
                  mergeSuggestion: `The child changed ${result.files.length} file${result.files.length === 1 ? '' : 's'} on branch ${child.branch} (base ${child.baseRef ?? 'unknown'}). Review the diff, then merge that branch into your branch (git merge ${child.branch}) or tell the person to merge or discard the worktree on the Agents page. Do not merge it without asking.`,
                }
              : {}),
          },
        }
      : {}),
  };
}

async function getSessionResultToolUnsafe(args: { id?: unknown; wait_seconds?: unknown }, env: ChildToolEnv): Promise<unknown> {
  const caller = callerOf(env);
  if ('error' in caller) return caller;
  let child = ownChild(env, caller, args.id);
  if ('error' in child) return child;
  const wait = typeof args.wait_seconds === 'number' && Number.isFinite(args.wait_seconds) ? Math.min(Math.max(args.wait_seconds, 0), 600) : 0;
  const end = Date.now() + wait * 1000;
  while (!FINISHED.has(child.status) && Date.now() < end) {
    await sleep(Math.min(env.pollMs, 100));
    const next = withDb(env, (db) => getChildSession(db, (child as ChildItem).id));
    if (!next) return { error: 'That child session no longer exists.' };
    child = next;
  }
  return describeChild(env, child, true);
}

async function listChildSessionsToolUnsafe(env: ChildToolEnv): Promise<unknown> {
  const caller = callerOf(env);
  if ('error' in caller) return caller;
  const children = withDb(env, (db) => listChildSessions(db, caller.id));
  return { children: children.map((child) => describeChild(env, child, false)), limits: { depth: MAX_CHILD_DEPTH, liveChildren: MAX_LIVE_CHILDREN } };
}

/** A busy database is a reason to try again, not a crash: the agent gets a plain error it can act on. */
async function guarded<T>(run: () => Promise<T>): Promise<T | { error: string }> {
  try {
    return await run();
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error);
    if (BUSY.test(text)) return { error: 'The ACC database is busy right now. Wait a moment and call again.' };
    throw error;
  }
}

export const startSessionTool = (args: Parameters<typeof startSessionToolUnsafe>[0], env: ChildToolEnv) => guarded(() => startSessionToolUnsafe(args, env));
export const sendToSessionTool = (args: Parameters<typeof sendToSessionToolUnsafe>[0], env: ChildToolEnv) => guarded(() => sendToSessionToolUnsafe(args, env));
export const getSessionResultTool = (args: Parameters<typeof getSessionResultToolUnsafe>[0], env: ChildToolEnv) =>
  guarded(() => getSessionResultToolUnsafe(args, env));
export const listChildSessionsTool = (env: ChildToolEnv) => guarded(() => listChildSessionsToolUnsafe(env));
