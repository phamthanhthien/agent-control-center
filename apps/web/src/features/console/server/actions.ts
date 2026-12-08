'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import {
  WorktreeError,
  agentForTarget,
  copyIntoWorktree,
  createWorktree,
  listAccWorktrees,
  pathKey,
  mergeWorktree,
  readWorktreeConfig,
  removeWorktree,
  runSetup,
  sharedAcpManager,
  worktreeStatus,
  type Decision,
  type HostOptions,
} from '@acc/acp';
import { acpEnabled, ACP_OFF_MESSAGE, listWorkspaces, prepareAcpSession } from '@acc/cli';
import {
  closeDatabase,
  decideAcpPermission,
  getAcpPermission,
  getResumableAcpSession,
  getSessionWorktree,
  listSessionWorktrees,
  openDatabase,
  setWorktreeState,
  ulid,
  type SessionWorktree,
} from '@acc/db';
import { homedir } from 'node:os';
import path from 'node:path';
import { assertLocalRequest } from '@/lib/server/local';
import { readableStartError } from './errors';
import { runManager } from './runs';

export interface AgentActionResult {
  ok: boolean;
  message: string;
  sessionId?: string;
  /** Files in conflict when a merge stopped. */
  conflicts?: string[];
}

const startSchema = z.object({
  agent: z.string().min(1).max(40),
  workspaceId: z.string().min(1).max(120),
  prompt: z.string().max(20_000).optional(),
  /** `current`: the checkout itself (default). `worktree`: a new git worktree on its own branch. */
  workspaceMode: z.enum(['current', 'worktree']).optional(),
  branch: z.string().max(200).optional(),
  base: z.string().max(200).optional(),
});
const textSchema = z.object({ sessionId: z.string().min(1).max(64), text: z.string().min(1).max(20_000) });
const idSchema = z.string().min(1).max(64);
const decisionSchema = z.enum(['allow_once', 'allow_session', 'reject']);

const fail = (error: unknown, fallback: string): AgentActionResult => ({ ok: false, message: error instanceof Error ? error.message : fallback });

/**
 * Run a prompt without holding the request. The turn goes on in this server process; its result reaches the page through the
 * session rows (the live stream), so a failure here is already recorded by the host as a failed turn.
 */
function runInBackground(sessionId: string, text: string): void {
  const host = sharedAcpManager().get(sessionId);
  if (!host) return;
  void host.prompt(text).catch(() => undefined);
}

/** Start a session with an agent in a registered workspace, and send the first prompt when there is one. */
export async function startAgentSession(input: {
  agent: string;
  workspaceId: string;
  prompt?: string;
  workspaceMode?: 'current' | 'worktree';
  branch?: string;
  base?: string;
}): Promise<AgentActionResult> {
  try {
    await assertLocalRequest();
    if (!acpEnabled()) return { ok: false, message: ACP_OFF_MESSAGE };
    const parsed = startSchema.safeParse(input);
    if (!parsed.success) return { ok: false, message: 'The request is not valid' };
    const workspace = (await listWorkspaces()).find((item) => item.id === parsed.data.workspaceId);
    if (!workspace) return { ok: false, message: 'Unknown workspace' };
    let cwd = workspace.path;
    let worktree: NonNullable<HostOptions['worktree']> | undefined;
    if (parsed.data.workspaceMode === 'worktree') {
      const branch = parsed.data.branch?.trim();
      if (!branch) return { ok: false, message: 'Give the new worktree a branch name' };
      const made = await createWorktree({
        repo: workspace.path,
        sessionKey: ulid().slice(-8),
        branch,
        ...(parsed.data.base?.trim() ? { base: parsed.data.base.trim() } : {}),
      });
      cwd = made.path;
      worktree = { path: made.path, branch: made.branch, baseRef: made.baseRef, baseSha: made.baseSha };
      // Setup runs before the agent starts. Its output is recorded in the session once it exists; a failed setup does not block the session.
      const config = readWorktreeConfig(workspace.path);
      copyIntoWorktree(workspace.path, made.path, config.copy);
      if (config.setup) {
        let output = '';
        const code = await runSetup(config.setup, made.path, (text) => (output = (output + text).slice(-24_000)));
        worktree.setup = { command: config.setup, output, ok: code === 0 };
      }
    }
    const prepared = prepareAcpSession({ agent: parsed.data.agent, cwd, workspaceId: workspace.id });
    const host = await sharedAcpManager().start({ ...prepared.options, decidedBy: 'web', ...(worktree ? { worktree } : {}) });
    if (parsed.data.prompt?.trim()) runInBackground(host.sessionId, parsed.data.prompt.trim());
    revalidatePath('/sessions');
    return {
      ok: true,
      message: worktree ? `Started ${parsed.data.agent} in ${workspace.id} on ${worktree.branch}` : `Started ${parsed.data.agent} in ${workspace.id}`,
      sessionId: host.sessionId,
    };
  } catch (error) {
    // A worktree made for a session that failed to start stays on disk (ACC never removes one by itself); the Cleanup view lists it only once a session row exists.
    return { ok: false, message: error instanceof WorktreeError ? error.message : readableStartError(error) };
  }
}

/**
 * Resume a session that ended because the server stopped: start the agent again and load the conversation with `session/load`.
 * The same session row goes on, so its timeline continues where it ended.
 */
export async function resumeAgentSession(sessionId: string): Promise<AgentActionResult> {
  try {
    await assertLocalRequest();
    if (!acpEnabled()) return { ok: false, message: ACP_OFF_MESSAGE };
    const id = idSchema.safeParse(sessionId);
    if (!id.success) return { ok: false, message: 'The request is not valid' };
    if (sharedAcpManager().get(id.data)) return { ok: false, message: 'This session is already running' };
    const db = openDatabase(path.join(process.env.ACC_HOME ?? path.join(homedir(), '.acc'), 'acc.db'));
    let old: ReturnType<typeof getResumableAcpSession>;
    try {
      old = getResumableAcpSession(db, id.data);
    } finally {
      closeDatabase(db);
    }
    if (!old) return { ok: false, message: 'This session cannot be resumed: it did not end because the server stopped' };
    const agent = agentForTarget(old.agent);
    if (!agent) return { ok: false, message: `ACC cannot run ${old.agent} sessions` };
    const workspace = (await listWorkspaces()).find((item) => item.id === old.workspaceId);
    if (!workspace) return { ok: false, message: 'The workspace of this session is no longer registered' };
    const prepared = prepareAcpSession({ agent, cwd: old.cwd, workspaceId: workspace.id });
    await sharedAcpManager().start({ ...prepared.options, decidedBy: 'web', resume: { sessionId: id.data } });
    revalidatePath('/sessions');
    return { ok: true, message: 'Session resumed', sessionId: id.data };
  } catch (error) {
    return { ok: false, message: readableStartError(error, 'Could not resume the session') };
  }
}

/** Send a prompt to a session this server runs. */
export async function sendAgentPrompt(input: { sessionId: string; text: string }): Promise<AgentActionResult> {
  try {
    await assertLocalRequest();
    const parsed = textSchema.safeParse(input);
    if (!parsed.success) return { ok: false, message: 'The request is not valid' };
    const host = sharedAcpManager().get(parsed.data.sessionId);
    if (!host) return { ok: false, message: 'This server does not run that session. It may have ended, or it runs in `acc run`.' };
    if (host.status === 'running' || host.status === 'waiting_permission') return { ok: false, message: 'The agent is still working on the last prompt' };
    runInBackground(parsed.data.sessionId, parsed.data.text);
    return { ok: true, message: 'Sent', sessionId: parsed.data.sessionId };
  } catch (error) {
    return fail(error, 'Could not send the prompt');
  }
}

/** Stop the turn in progress and keep the session open. */
export async function cancelAgentTurn(sessionId: string): Promise<AgentActionResult> {
  try {
    await assertLocalRequest();
    const id = idSchema.safeParse(sessionId);
    if (!id.success) return { ok: false, message: 'The request is not valid' };
    const host = sharedAcpManager().get(id.data);
    if (!host) return { ok: false, message: 'This server does not run that session' };
    await host.cancel();
    return { ok: true, message: 'Cancelled the turn' };
  } catch (error) {
    return fail(error, 'Could not cancel');
  }
}

/** End a session: stops the agent process and closes its open approval cards. */
export async function stopAgentSession(sessionId: string): Promise<AgentActionResult> {
  try {
    await assertLocalRequest();
    const id = idSchema.safeParse(sessionId);
    if (!id.success) return { ok: false, message: 'The request is not valid' };
    const stopped = await sharedAcpManager().stop(id.data, 'user');
    // A dev server or a test run of the session must not outlive it and keep its port.
    runManager().stopSession(id.data);
    revalidatePath('/sessions');
    return stopped ? { ok: true, message: 'Session stopped' } : { ok: false, message: 'This server does not run that session' };
  } catch (error) {
    return fail(error, 'Could not stop the session');
  }
}

/**
 * Answer an approval card. Works for a session that `acc run` hosts in another process too: the answer is written to the
 * database and that process reads it. For a session this server hosts, the waiting host is woken at once.
 */
export async function answerPermission(permissionId: string, decision: Decision): Promise<AgentActionResult> {
  try {
    await assertLocalRequest();
    const id = idSchema.safeParse(permissionId);
    const choice = decisionSchema.safeParse(decision);
    if (!id.success || !choice.success) return { ok: false, message: 'The request is not valid' };
    const file = path.join(process.env.ACC_HOME ?? path.join(homedir(), '.acc'), 'acc.db');
    const db = openDatabase(file);
    let done = false;
    let known = false;
    try {
      known = getAcpPermission(db, id.data) !== null;
      done = decideAcpPermission(db, id.data, choice.data, 'web');
    } finally {
      closeDatabase(db);
    }
    if (!known) return { ok: false, message: 'That request no longer exists' };
    if (!done) return { ok: false, message: 'That request was already answered' };
    sharedAcpManager().wake(id.data);
    return { ok: true, message: choice.data === 'reject' ? 'Rejected' : choice.data === 'allow_session' ? 'Allowed for this session' : 'Allowed once' };
  } catch (error) {
    return fail(error, 'Could not answer the request');
  }
}

/* ------------------------------------------------------------------------------------------------ worktrees */

const withDb = <T>(fn: (db: ReturnType<typeof openDatabase>) => T): T => {
  const db = openDatabase(path.join(process.env.ACC_HOME ?? path.join(homedir(), '.acc'), 'acc.db'));
  try {
    return fn(db);
  } finally {
    closeDatabase(db);
  }
};

export interface WorktreeInfo {
  path: string;
  branch: string | null;
  baseRef: string;
  baseSha: string;
  state: SessionWorktree['state'];
  exists: boolean;
  dirty: boolean;
  changed: string[];
  ahead: number;
  behind: number;
}

/** A session's worktree for an action: it must exist in the database and must not be running in this server. */
async function endedWorktree(sessionId: string): Promise<{ row: SessionWorktree; repo: string } | AgentActionResult> {
  const id = idSchema.safeParse(sessionId);
  if (!id.success) return { ok: false, message: 'The request is not valid' };
  if (sharedAcpManager().get(id.data)) return { ok: false, message: 'Stop the session first: its agent is still running in that worktree' };
  const row = withDb((db) => getSessionWorktree(db, id.data));
  if (!row) return { ok: false, message: 'This session has no worktree' };
  const workspace = (await listWorkspaces()).find((item) => item.id === row.workspaceId);
  if (!workspace) return { ok: false, message: 'The workspace of this session is no longer registered' };
  return { row, repo: workspace.path };
}

const isFailure = (value: unknown): value is AgentActionResult => typeof value === 'object' && value !== null && 'ok' in value;

/** Dirty and ahead/behind of the worktree of a session, for the header and the Cleanup view. */
export async function readWorktreeInfo(sessionId: string): Promise<WorktreeInfo | null> {
  // A request from another host throws here, like the other actions of this file; any other failure reads as "no information".
  await assertLocalRequest();
  try {
    const id = idSchema.safeParse(sessionId);
    if (!id.success) return null;
    const row = withDb((db) => getSessionWorktree(db, id.data));
    if (!row) return null;
    const status = await worktreeStatus({ path: row.path, base: row.baseSha || row.baseRef });
    return { path: row.path, baseRef: row.baseRef, baseSha: row.baseSha, state: row.state, ...status, branch: status.branch ?? row.branch };
  } catch {
    return null;
  }
}

/** Keep the worktree and its branch as they are. Only records the decision. */
export async function keepSessionWorktree(sessionId: string): Promise<AgentActionResult> {
  try {
    await assertLocalRequest();
    const found = await endedWorktree(sessionId);
    if (isFailure(found)) return found;
    withDb((db) => setWorktreeState(db, found.row.sessionId, 'kept'));
    revalidatePath('/console');
    return { ok: true, message: 'Kept the worktree and its branch' };
  } catch (error) {
    return fail(error, 'Could not keep the worktree');
  }
}

/** Merge the worktree branch into its base branch in the main checkout. A conflict stops the merge and lists the files. */
export async function mergeSessionWorktree(sessionId: string): Promise<AgentActionResult> {
  try {
    await assertLocalRequest();
    const found = await endedWorktree(sessionId);
    if (isFailure(found)) return found;
    const { row, repo } = found;
    const status = await worktreeStatus({ path: row.path, base: row.baseSha || row.baseRef });
    const branch = status.branch ?? row.branch;
    if (!branch) return { ok: false, message: 'The worktree is not on a branch, so there is nothing to merge' };
    const result = await mergeWorktree({ repo, branch, base: row.baseRef, worktree: row.path });
    withDb((db) => setWorktreeState(db, row.sessionId, 'merged'));
    revalidatePath('/console');
    const how = result.kind === 'fast-forward' ? 'Fast-forwarded' : result.kind === 'merge' ? 'Merged with a merge commit' : 'Already up to date:';
    return { ok: true, message: `${how} ${branch} into ${row.baseRef}` };
  } catch (error) {
    if (error instanceof WorktreeError) return { ok: false, message: error.message, ...(error.conflicts.length > 0 ? { conflicts: error.conflicts } : {}) };
    return fail(error, 'Could not merge the worktree');
  }
}

/** Remove the worktree folder. Refuses on uncommitted changes unless `discardChanges`. The branch goes too only with `deleteBranch`. */
export async function discardSessionWorktree(input: { sessionId: string; discardChanges?: boolean; deleteBranch?: boolean }): Promise<AgentActionResult> {
  try {
    await assertLocalRequest();
    const found = await endedWorktree(input.sessionId);
    if (isFailure(found)) return found;
    const { row, repo } = found;
    await removeWorktree({
      repo,
      path: row.path,
      ...(row.branch ? { branch: row.branch } : {}),
      force: input.discardChanges === true,
      deleteBranch: input.deleteBranch === true,
    });
    withDb((db) => setWorktreeState(db, row.sessionId, 'discarded'));
    revalidatePath('/console');
    return { ok: true, message: input.deleteBranch ? 'Removed the worktree and its branch' : 'Removed the worktree. The branch is still there.' };
  } catch (error) {
    if (error instanceof WorktreeError) return { ok: false, message: error.message };
    return fail(error, 'Could not remove the worktree');
  }
}

/** Remove a worktree folder that has no session (the session failed to start). It must be one git lists under `.worktrees/acc-*`. */
export async function discardOrphanWorktree(input: { workspace: string; path: string; discardChanges?: boolean }): Promise<AgentActionResult> {
  try {
    await assertLocalRequest();
    const workspace = (await listWorkspaces()).find((item) => item.id === input.workspace);
    if (!workspace) return { ok: false, message: 'The workspace is not registered' };
    const listed = (await listAccWorktrees(workspace.path)).find((item) => pathKey(item.path) === pathKey(input.path));
    if (!listed) return { ok: false, message: 'That folder is not a worktree ACC created in this repo' };
    if (withDb((db) => listSessionWorktrees(db).some((row) => pathKey(row.path) === pathKey(listed.path))))
      return { ok: false, message: 'A session owns this worktree. Use its Discard action' };
    await removeWorktree({ repo: workspace.path, path: listed.path, force: input.discardChanges === true });
    revalidatePath('/console');
    return { ok: true, message: 'Removed the worktree. Its branch is still there.' };
  } catch (error) {
    if (error instanceof WorktreeError) return { ok: false, message: error.message };
    return fail(error, 'Could not remove the worktree');
  }
}
