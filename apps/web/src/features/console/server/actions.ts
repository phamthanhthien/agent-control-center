'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import {
  AGENTS,
  WorktreeError,
  agentForTarget,
  copyIntoWorktree,
  createWorktree,
  ensureGlobalScratchDir,
  isGlobalWorkspace,
  listAccWorktrees,
  listRepoFiles,
  listWorktrees,
  pathKey,
  mergeWorktree,
  readWorktreeConfig,
  removeWorktree,
  routeMention,
  runSetup,
  sharedAcpManager,
  worktreeStatus,
  type Decision,
  type HostOptions,
  type Routed,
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
import { readEnabledAgents } from '@/lib/server/enabled-agents';
import { readRepoDetails, type RepoDetails } from './repos';
import { assertLocalRequest } from '@/lib/server/local';
import { ensureChildBroker } from './children';
import { readableStartError } from './errors';
import { runManager } from './runs';
import { sharedModelCache, type ModelsAnswer } from './model-probe';

export interface AgentActionResult {
  ok: boolean;
  message: string;
  sessionId?: string;
  /** Files in conflict when a merge stopped. */
  conflicts?: string[];
  /** The agent that got the message (a mention or the picker can differ from the agent that started the session). */
  agent?: string;
  /** True when the message waits for another agent's write turn to end. */
  queued?: boolean;
  waitingFor?: string | null;
}

const startSchema = z.object({
  agent: z.string().min(1).max(40),
  workspaceId: z.string().min(1).max(120),
  prompt: z.string().max(20_000).optional(),
  /** `current`: the checkout itself (default). `worktree`: a new git worktree on its own branch. */
  workspaceMode: z.enum(['current', 'worktree', 'existing']).optional(),
  branch: z.string().max(200).optional(),
  base: z.string().max(200).optional(),
  /** `existing`: a worktree folder the repository already has. It must be one of the repository's worktrees. */
  folder: z.string().max(1000).optional(),
  /** The model to ask the agent for when the session starts. */
  model: z.string().min(1).max(200).optional(),
  /** The first message is read-only: ACC refuses every change and command of it. */
  readOnly: z.boolean().optional(),
});
const textSchema = z.object({
  sessionId: z.string().min(1).max(64),
  text: z.string().min(1).max(20_000),
  /** The agent that answers. A `@agent` at the start of the text wins over it. Default: the agent that answered last. */
  agent: z.string().min(1).max(40).optional(),
  model: z.string().min(1).max(200).optional(),
  /** ACC refuses every change and command of the turn, so it can run next to another agent's write turn. */
  readOnly: z.boolean().optional(),
});
const handoffSchema = z.object({
  sessionId: z.string().min(1).max(64),
  agent: z.string().min(1).max(40),
  instruction: z.string().max(20_000).optional(),
  model: z.string().min(1).max(200).optional(),
  readOnly: z.boolean().optional(),
});
const idSchema = z.string().min(1).max(64);
const decisionSchema = z.enum(['allow_once', 'allow_session', 'reject']);

const fail = (error: unknown, fallback: string): AgentActionResult => ({ ok: false, message: error instanceof Error ? error.message : fallback });

/** The agents the dashboard may start now: the tools switched on in acc.config.yaml. */
function enabledAgentIds(): string[] {
  const on = new Set(readEnabledAgents());
  return Object.values(AGENTS)
    .filter((spec) => on.has(spec.target))
    .map((spec) => spec.id);
}

const DEFAULT_HANDOFF = 'Continue the work of the other agents in this session. Start by checking what they changed, then say what you will do next.';

/**
 * Send a message to an agent of a session, without holding the request. The turn goes on in this server process; its result
 * reaches the page through the session rows (the live stream), so a failure is already recorded as a failed turn. An agent that has
 * not taken part yet is started here, and gets the handoff block with what it missed.
 */
async function deliver(input: z.infer<typeof textSchema>, options: { mentions: boolean } = { mentions: true }): Promise<AgentActionResult> {
  const manager = sharedAcpManager();
  const host = manager.get(input.sessionId);
  const conversation = manager.conversation(input.sessionId);
  if (!host || !conversation) return { ok: false, message: 'This server does not run that session. It may have ended, or it runs in `acc run`.' };
  const on = enabledAgentIds();
  // A mention names an agent only when it is one the person can start; any other `@name` is part of the message.
  const aliases = Object.fromEntries(Object.values(AGENTS).map((spec) => [spec.target, spec.id]));
  const routed: Routed = options.mentions ? routeMention(input.text, on, aliases) : { text: input.text };
  const agent = routed.agent ?? input.agent;
  const text = routed.text.trim();
  if (routed.agent && !text) return { ok: false, message: `Write a message after @${routed.agent}` };
  if (agent && !on.includes(agent) && !conversation.host(agent))
    return { ok: false, message: `${AGENTS[agent]?.label ?? agent} is switched off in Settings > AI tools` };
  const cwd = host.cwd;
  const workspaceId = host.workspaceId;
  const open = (id: string): HostOptions => ({ ...prepareAcpSession({ agent: id, cwd, workspaceId, sessionId: input.sessionId }).options, decidedBy: 'web' });
  const sent = await conversation.send(
    { text, ...(agent ? { agent } : {}), ...(input.model ? { model: input.model } : {}), ...(input.readOnly ? { readOnly: true } : {}) },
    open
  );
  const label = AGENTS[sent.agent]?.label ?? sent.agent;
  const waiting = sent.waitingFor ? (AGENTS[sent.waitingFor]?.label ?? sent.waitingFor) : null;
  return {
    ok: true,
    message: sent.queued ? `Waiting for ${waiting ?? 'the other agent'} to finish, then ${label} gets it` : 'Sent',
    sessionId: input.sessionId,
    agent: sent.agent,
    queued: sent.queued,
    waitingFor: sent.waitingFor,
  };
}

/** Start a session with an agent in a registered workspace, and send the first prompt when there is one. */
export async function startAgentSession(input: {
  agent: string;
  workspaceId: string;
  prompt?: string;
  workspaceMode?: 'current' | 'worktree' | 'existing';
  branch?: string;
  base?: string;
  folder?: string;
  model?: string;
  readOnly?: boolean;
}): Promise<AgentActionResult> {
  try {
    await assertLocalRequest();
    if (!acpEnabled()) return { ok: false, message: ACP_OFF_MESSAGE };
    const parsed = startSchema.safeParse(input);
    if (!parsed.success) return { ok: false, message: 'The request is not valid' };
    if (isGlobalWorkspace(parsed.data.workspaceId)) return await startGlobalSession(parsed.data);
    const workspace = (await listWorkspaces()).find((item) => item.id === parsed.data.workspaceId);
    if (!workspace) return { ok: false, message: 'Unknown workspace' };
    let cwd = workspace.path;
    let worktree: NonNullable<HostOptions['worktree']> | undefined;
    if (parsed.data.workspaceMode === 'existing') {
      // Only a folder git lists as a worktree of this repository: the form cannot point an agent at any other folder.
      const wanted = parsed.data.folder ? pathKey(parsed.data.folder) : '';
      const found = (await listWorktrees(workspace.path)).find((tree) => pathKey(tree.path) === wanted);
      if (!found) return { ok: false, message: 'That folder is not a worktree of this repository' };
      cwd = found.path;
    } else if (parsed.data.workspaceMode === 'worktree') {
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
    // The id is chosen now so the session's MCP server knows it: a child and its parent share a folder, and the folder alone cannot tell them apart.
    const prepared = prepareAcpSession({ agent: parsed.data.agent, cwd, workspaceId: workspace.id, sessionId: ulid() });
    ensureChildBroker();
    const host = await sharedAcpManager().start({
      ...prepared.options,
      decidedBy: 'web',
      ...(worktree ? { worktree } : {}),
      ...(parsed.data.model ? { model: parsed.data.model } : {}),
    });
    // The first prompt goes through the conversation like every later one, so it counts as the turn that may write.
    if (parsed.data.prompt?.trim())
      void sharedAcpManager()
        .conversation(host.sessionId)
        ?.send({ text: parsed.data.prompt.trim(), ...(parsed.data.readOnly ? { readOnly: true } : {}) })
        .catch(() => undefined);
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

const accHomeDir = () => process.env.ACC_HOME ?? path.join(homedir(), '.acc');

/**
 * A session with no repository: the agent works in `~/.acc/scratch` (made when missing) and reaches every registered repo through
 * ACC's MCP server. The workspace choice (current, worktree, existing) does not apply.
 */
async function startGlobalSession(input: z.infer<typeof startSchema>): Promise<AgentActionResult> {
  const cwd = ensureGlobalScratchDir(accHomeDir());
  const prepared = prepareAcpSession({ agent: input.agent, cwd, workspaceId: input.workspaceId, sessionId: ulid() });
  ensureChildBroker();
  const host = await sharedAcpManager().start({ ...prepared.options, decidedBy: 'web', ...(input.model ? { model: input.model } : {}) });
  if (input.prompt?.trim())
    void sharedAcpManager()
      .conversation(host.sessionId)
      ?.send({ text: input.prompt.trim(), ...(input.readOnly ? { readOnly: true } : {}) })
      .catch(() => undefined);
  revalidatePath('/sessions');
  return { ok: true, message: `Started ${input.agent} globally`, sessionId: host.sessionId };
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
    // A Global session resumes in its scratch folder; any other needs its workspace to be registered still.
    const global = isGlobalWorkspace(old.workspaceId);
    const workspace = global ? null : (await listWorkspaces()).find((item) => item.id === old.workspaceId);
    if (!global && !workspace) return { ok: false, message: 'The workspace of this session is no longer registered' };
    const cwd = global ? ensureGlobalScratchDir(accHomeDir()) : old.cwd;
    const prepared = prepareAcpSession({ agent, cwd, workspaceId: workspace?.id ?? old.workspaceId, sessionId: id.data });
    ensureChildBroker();
    await sharedAcpManager().start({ ...prepared.options, decidedBy: 'web', resume: { sessionId: id.data } });
    revalidatePath('/sessions');
    return { ok: true, message: 'Session resumed', sessionId: id.data };
  } catch (error) {
    return { ok: false, message: readableStartError(error, 'Could not resume the session') };
  }
}

/**
 * Send a message to a session this server runs. `agent` picks who answers (a `@kiro` at the start of the text wins); the agent
 * that answered last is the default. An agent that has not taken part yet joins the session here.
 */
export async function sendAgentPrompt(input: {
  sessionId: string;
  text: string;
  agent?: string;
  model?: string;
  readOnly?: boolean;
}): Promise<AgentActionResult> {
  try {
    await assertLocalRequest();
    const parsed = textSchema.safeParse(input);
    if (!parsed.success) return { ok: false, message: 'The request is not valid' };
    return await deliver(parsed.data);
  } catch (error) {
    return fail(error, 'Could not send the prompt');
  }
}

/**
 * Hand the session to another agent: it gets the handoff block (what the others did, the files changed, open permission notes)
 * and the instruction, as its next message. Without an instruction it is asked to check the others' work and carry on.
 */
export async function handoffAgentSession(input: {
  sessionId: string;
  agent: string;
  instruction?: string;
  model?: string;
  readOnly?: boolean;
}): Promise<AgentActionResult> {
  try {
    await assertLocalRequest();
    const parsed = handoffSchema.safeParse(input);
    if (!parsed.success) return { ok: false, message: 'The request is not valid' };
    const { instruction, ...rest } = parsed.data;
    // The chosen agent is the target: an @mention in the instruction is text, not a second routing.
    return await deliver({ ...rest, text: instruction?.trim() || DEFAULT_HANDOFF }, { mentions: false });
  } catch (error) {
    return fail(error, 'Could not hand off the session');
  }
}

/** Stop the turn in progress and keep the session open. */
export async function cancelAgentTurn(sessionId: string): Promise<AgentActionResult> {
  try {
    await assertLocalRequest();
    const id = idSchema.safeParse(sessionId);
    if (!id.success) return { ok: false, message: 'The request is not valid' };
    const conversation = sharedAcpManager().conversation(id.data);
    if (!conversation) return { ok: false, message: 'This server does not run that session' };
    // Every agent's turn in progress stops, and the messages that wait are dropped.
    await conversation.cancel();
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

/** The state of one registered repository, for the new-session form. */
export async function loadRepoDetails(workspaceId: string): Promise<{ ok: boolean; message: string; details: RepoDetails | null }> {
  try {
    await assertLocalRequest();
    if (typeof workspaceId !== 'string' || workspaceId.length === 0 || workspaceId.length > 120)
      return { ok: false, message: 'The request is not valid', details: null };
    const details = await readRepoDetails(workspaceId);
    return details ? { ok: true, message: '', details } : { ok: false, message: 'Unknown workspace', details: null };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'Could not read the repository', details: null };
  }
}

const MENTION_CACHE_MS = 15_000;
const mentionCache = new Map<string, { at: number; files: string[] }>();

/** File names of the folder a session works in, for the `@` menu of the message box. Names only, never contents. */
export async function listMentionFiles(sessionId: string, query: string): Promise<{ ok: boolean; message: string; files: string[] }> {
  try {
    await assertLocalRequest();
    const id = idSchema.safeParse(sessionId);
    if (!id.success || typeof query !== 'string' || query.length > 200) return { ok: false, message: 'The request is not valid', files: [] };
    const cwd = withDb(
      (db) =>
        (db.$sqlite.prepare("SELECT origin_path AS cwd FROM agent_sessions WHERE id = ? AND source = 'acp'").get(id.data) as { cwd: string | null } | undefined)
          ?.cwd ?? null
    );
    if (!cwd) return { ok: true, message: '', files: [] };
    const hit = mentionCache.get(cwd);
    const files = hit && Date.now() - hit.at < MENTION_CACHE_MS ? hit.files : await listRepoFiles(cwd);
    if (!hit || hit.files !== files) mentionCache.set(cwd, { at: Date.now(), files });
    const q = query.toLowerCase();
    return { ok: true, message: '', files: (q ? files.filter((name) => name.toLowerCase().includes(q)) : files).slice(0, 200) };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'Could not list files', files: [] };
  }
}

/**
 * The models an agent offers, for the model picker of the start form. It answers from a 24 hour cache; `refresh` asks the agent
 * again. The probe has a short timeout, never touches a repository and never fails the form: an error is an empty answer with
 * `failed` set, and the form keeps the models of past sessions.
 */
export async function loadAgentModels(agent: string, refresh = false): Promise<ModelsAnswer> {
  await assertLocalRequest();
  const none: ModelsAnswer = { models: [], at: 0, failed: true };
  if (typeof agent !== 'string' || !acpEnabled()) return none;
  const spec = AGENTS[agent];
  if (!spec || !readEnabledAgents().includes(spec.target)) return none;
  return sharedModelCache().get(agent, { refresh: refresh === true });
}
