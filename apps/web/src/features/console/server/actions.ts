'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { agentForTarget, sharedAcpManager, type Decision } from '@acc/acp';
import { acpEnabled, ACP_OFF_MESSAGE, listWorkspaces, prepareAcpSession } from '@acc/cli';
import { closeDatabase, decideAcpPermission, getAcpPermission, getResumableAcpSession, openDatabase } from '@acc/db';
import { homedir } from 'node:os';
import path from 'node:path';
import { assertLocalRequest } from '@/lib/server/local';
import { readableStartError } from './errors';

export interface AgentActionResult {
  ok: boolean;
  message: string;
  sessionId?: string;
}

const startSchema = z.object({
  agent: z.string().min(1).max(40),
  workspaceId: z.string().min(1).max(120),
  prompt: z.string().max(20_000).optional(),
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
export async function startAgentSession(input: { agent: string; workspaceId: string; prompt?: string }): Promise<AgentActionResult> {
  try {
    await assertLocalRequest();
    if (!acpEnabled()) return { ok: false, message: ACP_OFF_MESSAGE };
    const parsed = startSchema.safeParse(input);
    if (!parsed.success) return { ok: false, message: 'The request is not valid' };
    const workspace = (await listWorkspaces()).find((item) => item.id === parsed.data.workspaceId);
    if (!workspace) return { ok: false, message: 'Unknown workspace' };
    const prepared = prepareAcpSession({ agent: parsed.data.agent, cwd: workspace.path, workspaceId: workspace.id });
    const host = await sharedAcpManager().start({ ...prepared.options, decidedBy: 'web' });
    if (parsed.data.prompt?.trim()) runInBackground(host.sessionId, parsed.data.prompt.trim());
    revalidatePath('/sessions');
    return { ok: true, message: `Started ${parsed.data.agent} in ${workspace.id}`, sessionId: host.sessionId };
  } catch (error) {
    return { ok: false, message: readableStartError(error) };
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
