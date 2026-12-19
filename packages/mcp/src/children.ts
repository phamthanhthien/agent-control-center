import { homedir } from 'node:os';
import path from 'node:path';
import { isAgentId } from '@acc/acp/agents';
import {
  MAX_CHILD_DEPTH,
  MAX_LIVE_CHILDREN,
  RESULT_MAX_BYTES,
  capBytes,
  type AcpPermissionRow,
  type BrokerBeat,
  type ChildItem,
  type ChildResult,
  type SessionRequest,
  type StartPayload,
} from '@acc/db';
import { BUSY, mcpDb, type OpenSessionRow } from './db-ops.js';
import { callerPosition, describeTeamRole, loadTeamRoleContext, resolveStartRole, startableRoles } from './team-roles.js';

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
  /** ACC package root (registry agents), set by the MCP server. */
  accRoot: string;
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

export function childToolEnv(accRoot = process.cwd()): ChildToolEnv {
  const accHome = process.env.ACC_HOME ?? path.join(homedir(), '.acc');
  return {
    accHome,
    accRoot,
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

const NOT_IN_SESSION = 'Child sessions work in a session started from the ACC Agents page. This MCP server was not started by one.';

async function callerOf(env: ChildToolEnv): Promise<OpenSessionRow | { error: string }> {
  if (!env.sessionId && !env.sessionCwd) return { error: NOT_IN_SESSION };
  const found = (
    env.sessionId ? await mcpDb(env.accHome, 'sessionById', { id: env.sessionId }) : await mcpDb(env.accHome, 'sessionByCwd', { cwd: env.sessionCwd })
  ) as OpenSessionRow | null;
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
    const card = (await mcpDb(env.accHome, 'getPermission', { id: remembered })) as AcpPermissionRow | null;
    if (card && card.status === 'allowed') return { verdict: 'allowed', cardId: card.id };
    env.remembered.cardId = null;
  }
  const cardId = await mcpDb(env.accHome, 'createPermission', {
    input: {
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
    },
  });
  const end = Date.now() + env.approvalMs;
  while (Date.now() < end) {
    const card = (await mcpDb(env.accHome, 'getPermission', { id: cardId })) as AcpPermissionRow | null;
    if (!card) return { verdict: 'rejected' };
    if (card.status === 'allowed') {
      if (card.decision === 'allow_session') env.remembered.cardId = card.id;
      return { verdict: 'allowed', cardId: card.id };
    }
    if (card.status === 'rejected' || card.status === 'cancelled') return { verdict: 'rejected' };
    await sleep(env.pollMs);
  }
  await mcpDb(env.accHome, 'cancelPermission', { id: cardId, by: 'timeout' });
  return { verdict: 'not-answered' };
}

/** Wait until the dashboard has answered a request. Gives up when nobody takes it, or when it takes too long to open. */
async function awaitAnswer(env: ChildToolEnv, requestId: string): Promise<SessionRequest | { error: string }> {
  const startedAt = Date.now();
  for (;;) {
    const request = (await mcpDb(env.accHome, 'getSessionRequest', { id: requestId })) as SessionRequest | null;
    if (!request) return { error: 'The request disappeared' };
    if (request.status === 'done') return request;
    if (request.status === 'error' || request.status === 'cancelled') {
      const error = typeof request.result?.error === 'string' ? request.result.error : 'The request was refused';
      return { error };
    }
    const waited = Date.now() - startedAt;
    if (request.status === 'queued' && waited > env.pickupMs) {
      await mcpDb(env.accHome, 'cancelSessionRequest', { id: requestId });
      return { error: NO_DASHBOARD };
    }
    if (waited > env.openMs) return { error: 'The dashboard is still starting it. Call list_child_sessions in a moment to see whether it opened.' };
    await sleep(Math.min(env.pollMs, 100));
  }
}

/* ------------------------------------------------------------------------------------------------ the four tools */

const MAX_PROMPT = 8000;

async function startSessionToolUnsafe(
  args: { agent?: unknown; prompt?: unknown; workspace?: unknown; readonly?: unknown; role?: unknown },
  env: ChildToolEnv
): Promise<unknown> {
  const caller = await callerOf(env);
  if ('error' in caller) return caller;
  const agent = typeof args.agent === 'string' ? args.agent.trim().toLowerCase() : '';
  let prompt = typeof args.prompt === 'string' ? args.prompt.trim() : '';
  const workspace = args.workspace === 'worktree' ? 'worktree' : args.workspace === undefined || args.workspace === 'shared' ? 'shared' : null;
  let readonly = args.readonly === true;
  const roleId = typeof args.role === 'string' ? args.role.trim() : '';
  if (!isAgentId(agent))
    return { error: `Unknown agent "${agent}". Use the id of an agent that is switched on in ACC (for example kiro, cursor, claude or codex).` };
  if (!prompt) return { error: 'Give the child a prompt: what it should do and what to report back.' };
  if (prompt.length > MAX_PROMPT) return { error: `The prompt is too long (${prompt.length} characters, the most is ${MAX_PROMPT}).` };
  if (!workspace) return { error: 'workspace is "shared" (the folder of this session) or "worktree" (its own git worktree).' };

  const teamMode = (await mcpDb(env.accHome, 'workspaceTeamMode', { workspaceId: caller.workspaceId })) as 'off' | 'on';
  const teamModeOn = teamMode === 'on';
  if (teamModeOn && !roleId) return { error: 'Team mode is on: pass role (see list_team_roles).' };

  let payload: StartPayload = { agent, prompt, workspace, readonly };
  if (roleId) {
    const position = callerPosition(caller.teamPosition, teamModeOn);
    const ctx = loadTeamRoleContext(env.accRoot, caller.workspaceId || undefined, { ...process.env, ACC_HOME: env.accHome });
    const resolved = resolveStartRole({
      roleId,
      agent,
      prompt,
      readonly,
      roles: ctx.roles,
      tiers: ctx.tiers,
      caller: position,
      teamModeOn,
    });
    if ('error' in resolved) return resolved;
    prompt = resolved.prompt;
    if (prompt.length > MAX_PROMPT) return { error: `The prompt with the role body is too long (${prompt.length} characters, the most is ${MAX_PROMPT}).` };
    readonly = resolved.readonly;
    payload = {
      agent,
      prompt,
      workspace,
      readonly,
      role: resolved.role.name,
      teamRole: resolved.role.name,
      teamPosition: resolved.role.position ?? undefined,
      ...(resolved.role.commands?.length ? { commands: resolved.role.commands } : {}),
      ...(resolved.model ? { model: resolved.model } : {}),
    };
  }

  // Refused before the person is asked: a card for something that cannot start only gets in the way.
  const depth = caller.depth + 1;
  if (depth > MAX_CHILD_DEPTH)
    return { error: `Too deep: a child session may be at most ${MAX_CHILD_DEPTH} levels below a main session, and this one is at level ${caller.depth}.` };
  const live = await mcpDb(env.accHome, 'countLiveChildren', { id: caller.id });
  if (live >= MAX_LIVE_CHILDREN)
    return {
      error: `This session already has ${live} live children (the most is ${MAX_LIVE_CHILDREN}). Read a result with get_session_result and wait for one to finish, or ask the person to stop one.`,
    };
  const beat = (await mcpDb(env.accHome, 'readBrokerBeat')) as BrokerBeat | null;
  if (!beat) return { error: NO_DASHBOARD };
  if (beat.liveHosts >= beat.maxHosts)
    return { error: `ACC already runs ${beat.liveHosts} agents (the most is ${beat.maxHosts}). Try again when one has stopped.` };

  const roleLabel = payload.teamRole ? ` · role ${payload.teamRole}` : '';
  const summary = `${agent}${roleLabel} · ${workspace === 'worktree' ? 'own worktree' : 'this folder'} · ${readonly ? 'read-only' : 'may change files'}`;
  const cardPrompt = (typeof args.prompt === 'string' ? args.prompt.trim() : prompt).replace(/\s+/g, ' ').slice(0, 300);
  const verdict = await approve(env, caller.id, 'Start a child session', `${summary}: ${cardPrompt}`);
  if (verdict.verdict === 'rejected')
    return { status: 'rejected', message: 'The person rejected starting this child session. Do not try again unless they ask.' };
  if (verdict.verdict === 'not-answered')
    return { status: 'not-answered', message: 'Nobody answered the approval card in time, so nothing started. Ask the person to approve it, then call again.' };

  const requestId = await mcpDb(env.accHome, 'createSessionRequest', {
    input: { kind: 'start', parentId: caller.id, permissionId: verdict.cardId, payload },
  });
  const answered = await awaitAnswer(env, requestId);
  if ('error' in answered) return answered;
  return { ...answered.result, status: answered.result?.status ?? 'started', note: 'Started. Read the answer with get_session_result.' };
}

/** A child of the caller, or an error text. Only direct children: an agent does not reach into a branch it did not start. */
async function ownChild(env: ChildToolEnv, caller: OpenSessionRow, id: unknown): Promise<ChildItem | { error: string }> {
  const childId = typeof id === 'string' ? id.trim() : '';
  if (!childId) return { error: 'Pass the id of a child session (list_child_sessions lists them).' };
  const child = (await mcpDb(env.accHome, 'getChildSession', { id: childId })) as ChildItem | null;
  if (!child || child.parentId !== caller.id) return { error: `"${childId}" is not a child of this session.` };
  return child;
}

async function sendToSessionToolUnsafe(args: { id?: unknown; text?: unknown }, env: ChildToolEnv): Promise<unknown> {
  const caller = await callerOf(env);
  if ('error' in caller) return caller;
  const child = await ownChild(env, caller, args.id);
  if ('error' in child) return child;
  const text = typeof args.text === 'string' ? args.text.trim() : '';
  if (!text) return { error: 'Write the message to send.' };
  if (text.length > MAX_PROMPT) return { error: `The message is too long (${text.length} characters, the most is ${MAX_PROMPT}).` };
  if (!child.live) return { error: 'That child has ended, so it cannot take a message. Its result can still be read with get_session_result.' };
  if (!(await mcpDb(env.accHome, 'readBrokerBeat'))) return { error: NO_DASHBOARD };
  const requestId = await mcpDb(env.accHome, 'createSessionRequest', {
    input: { kind: 'send', parentId: caller.id, targetId: child.id, payload: { text } },
  });
  const answered = await awaitAnswer(env, requestId);
  if ('error' in answered) return answered;
  return { id: child.id, status: 'sent', ...(answered.result?.queued ? { queued: true } : {}) };
}

const FINISHED = new Set(['idle', 'ended', 'failed']);

async function describeChild(env: ChildToolEnv, child: ChildItem, withResult: boolean): Promise<Record<string, unknown>> {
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
  const result = (await mcpDb(env.accHome, 'childResult', { id: child.id })) as ChildResult;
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
  const caller = await callerOf(env);
  if ('error' in caller) return caller;
  let child = await ownChild(env, caller, args.id);
  if ('error' in child) return child;
  const wait = typeof args.wait_seconds === 'number' && Number.isFinite(args.wait_seconds) ? Math.min(Math.max(args.wait_seconds, 0), 600) : 0;
  const end = Date.now() + wait * 1000;
  const childId = child.id;
  const waitId =
    wait > 0 && !FINISHED.has(child.status)
      ? await mcpDb(env.accHome, 'recordChildWait', { parentId: caller.id, childId, deadline: end }).catch(() => null)
      : null;
  try {
    while (!FINISHED.has(child.status) && Date.now() < end) {
      await sleep(Math.min(env.pollMs, 100));
      const next = await mcpDb(env.accHome, 'getChildSession', { id: childId });
      if (!next) return { error: 'That child session no longer exists.' };
      child = next;
    }
  } finally {
    if (waitId) await mcpDb(env.accHome, 'finishChildWait', { id: waitId }).catch(() => undefined);
  }
  return await describeChild(env, child, true);
}

async function listChildSessionsToolUnsafe(env: ChildToolEnv): Promise<unknown> {
  const caller = await callerOf(env);
  if ('error' in caller) return caller;
  const children = (await mcpDb(env.accHome, 'listChildSessions', { id: caller.id })) as ChildItem[];
  return {
    children: await Promise.all(children.map((child) => describeChild(env, child, false))),
    limits: { depth: MAX_CHILD_DEPTH, liveChildren: MAX_LIVE_CHILDREN },
  };
}

async function listTeamRolesToolUnsafe(args: { agent?: unknown }, env: ChildToolEnv): Promise<unknown> {
  const caller = await callerOf(env);
  if ('error' in caller) return caller;
  const teamMode = (await mcpDb(env.accHome, 'workspaceTeamMode', { workspaceId: caller.workspaceId })) as 'off' | 'on';
  const position = callerPosition(caller.teamPosition, teamMode === 'on');
  const agent = typeof args.agent === 'string' ? args.agent.trim().toLowerCase() : undefined;
  const ctx = loadTeamRoleContext(env.accRoot, caller.workspaceId || undefined, { ...process.env, ACC_HOME: env.accHome });
  const roles = startableRoles(ctx.roles, position).map((role) => describeTeamRole(role, agent, ctx.tiers));
  return { position, teamMode, roles };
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
export const listTeamRolesTool = (args: { agent?: unknown }, env: ChildToolEnv) => guarded(() => listTeamRolesToolUnsafe(args, env));
