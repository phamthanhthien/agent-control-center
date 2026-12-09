'use server';

import { z } from 'zod';
import { AGENTS, isAgentId, sharedAcpManager, type AcpHost } from '@acc/acp';
import { acpEnabled, ACP_OFF_MESSAGE, prepareAcpSession } from '@acc/cli';
import { deleteSideSession, getSideSession } from '@acc/db';
import { assertLocalRequest } from '@/lib/server/local';
import { readEnabledAgents } from '@/lib/server/enabled-agents';
import { readableStartError } from './errors';
import { SIDE_IDLE_MS, accHomeDir, buildContextFor, readSideChat, readSideChats, readSideParent, withSideDb, type SideChatList, type SideThread } from './side';

export interface SideActionResult {
  ok: boolean;
  message: string;
  sideId?: string;
}

const idSchema = z.string().min(1).max(64);
const sendSchema = z.object({
  parentId: idSchema,
  sideId: idSchema.optional(),
  agent: z.string().min(1).max(40).optional(),
  text: z.string().min(1).max(8_000),
});

const fail = (error: unknown, fallback: string): SideActionResult => ({ ok: false, message: error instanceof Error ? error.message : fallback });

/** The turn runs in this server process; its text reaches the page through the session rows. A failure is recorded by the host. */
function runInBackground(host: AcpHost, text: string, context: string | undefined): void {
  void host.prompt(text, context ? { context } : {}).catch(() => undefined);
}

/**
 * Ask a question in a side chat. Without `sideId` a new chat starts next to the session, with the agent of the person's choice
 * (default: the session's own). With one, the chat goes on: the running host answers, or, after an idle stop, a new host opens
 * the same chat and gets ACC's context block plus the earlier text of the thread. The main session is never touched.
 */
export async function askSideChat(input: { parentId: string; sideId?: string; agent?: string; text: string }): Promise<SideActionResult> {
  try {
    await assertLocalRequest();
    if (!acpEnabled()) return { ok: false, message: ACP_OFF_MESSAGE };
    const parsed = sendSchema.safeParse(input);
    if (!parsed.success) return { ok: false, message: 'The request is not valid' };
    const { parentId, sideId, text } = parsed.data;
    const parent = readSideParent(parentId);
    if (!parent) return { ok: false, message: 'This session cannot have a side chat' };
    const manager = sharedAcpManager();

    if (sideId) {
      const side = withSideDb((db) => getSideSession(db, sideId), null);
      if (!side || side.parentId !== parentId) return { ok: false, message: 'That side chat does not belong to this session' };
      const running = manager.get(sideId);
      if (running) {
        if (running.status === 'running' || running.status === 'waiting_permission')
          return { ok: false, message: 'The agent is still answering the last question' };
        runInBackground(running, text, undefined);
        return { ok: true, message: 'Sent', sideId };
      }
      const prepared = prepareAcpSession({ agent: agentOf(side.agent), cwd: parent.cwd, workspaceId: parent.workspaceId });
      const context = await buildContextFor(parentId, sideId);
      const host = await manager.start({
        ...prepared.options,
        mcpServers: [],
        decidedBy: 'web',
        kind: 'side',
        parentSessionId: parentId,
        policy: 'readonly',
        idleMs: SIDE_IDLE_MS,
        reuse: { sessionId: sideId },
      });
      runInBackground(host, text, context);
      return { ok: true, message: 'Sent', sideId: host.sessionId };
    }

    const agent = parsed.data.agent ?? agentOf(parent.agent);
    const problem = agentProblem(agent);
    if (problem) return { ok: false, message: problem };
    const prepared = prepareAcpSession({ agent, cwd: parent.cwd, workspaceId: parent.workspaceId });
    const context = await buildContextFor(parentId, null);
    const host = await manager.start({
      ...prepared.options,
      // A helper chat does not need ACC's memory tools, and none of them should write while it is read-only.
      mcpServers: [],
      decidedBy: 'web',
      kind: 'side',
      parentSessionId: parentId,
      policy: 'readonly',
      idleMs: SIDE_IDLE_MS,
    });
    runInBackground(host, text, context);
    return { ok: true, message: 'Sent', sideId: host.sessionId };
  } catch (error) {
    return { ok: false, message: readableStartError(error, 'Could not start the side chat') };
  }
}

/** The adapter id of a session's target (`claude-code` is the target of the `claude` adapter). Falls back to the value itself. */
function agentOf(target: string): string {
  return Object.values(AGENTS).find((spec) => spec.target === target)?.id ?? target;
}

/** Why an agent cannot be used for a side chat: unknown, or its adapter is switched off. Null when it can. */
function agentProblem(agent: string): string | null {
  if (!isAgentId(agent)) return `Unknown agent "${agent}"`;
  const spec = AGENTS[agent];
  if (!spec || !readEnabledAgents().includes(spec.target)) return `${spec?.label ?? agent} is not switched on`;
  return null;
}

/** Stop the agent of a side chat now. The chat stays in the list and opens again with the next question. */
export async function closeSideChat(sideId: string): Promise<SideActionResult> {
  try {
    await assertLocalRequest();
    const id = idSchema.safeParse(sideId);
    if (!id.success) return { ok: false, message: 'The request is not valid' };
    if (!withSideDb((db) => getSideSession(db, id.data), null)) return { ok: false, message: 'That side chat does not exist' };
    await sharedAcpManager().stop(id.data, 'user');
    return { ok: true, message: 'Closed' };
  } catch (error) {
    return fail(error, 'Could not close the side chat');
  }
}

/** Delete a side chat with its thread. Its agent is stopped first. A main session is never deleted by this. */
export async function deleteSideChat(sideId: string): Promise<SideActionResult> {
  try {
    await assertLocalRequest();
    const id = idSchema.safeParse(sideId);
    if (!id.success) return { ok: false, message: 'The request is not valid' };
    if (!withSideDb((db) => getSideSession(db, id.data), null)) return { ok: false, message: 'That side chat does not exist' };
    await sharedAcpManager().stop(id.data, 'delete');
    const done = withSideDb((db) => deleteSideSession(db, accHomeDir(), id.data), false);
    return done ? { ok: true, message: 'Deleted' } : { ok: false, message: 'That side chat does not exist' };
  } catch (error) {
    return fail(error, 'Could not delete the side chat');
  }
}

/** The side chats of a session and the thread of one of them, for the popover. Read-only; they still check the host. */
export async function loadSideChats(parentId: string): Promise<SideChatList> {
  await assertLocalRequest();
  const id = idSchema.safeParse(parentId);
  return id.success ? readSideChats(id.data) : { chats: [] };
}

export async function loadSideChat(sideId: string): Promise<SideThread | null> {
  await assertLocalRequest();
  const id = idSchema.safeParse(sideId);
  return id.success ? readSideChat(id.data) : null;
}
