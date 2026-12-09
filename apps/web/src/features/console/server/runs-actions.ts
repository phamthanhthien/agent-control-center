'use server';

import { z } from 'zod';
import { detectCommands } from '@acc/acp';
import { assertLocalRequest } from '@/lib/server/local';
import { runManager, runTarget } from './runs';

/* Start, stop and restart a command of a session, and the text "Send to agent" puts in the composer. Every action starts with the
 * local-origin check and validates its input. Stopping needs no confirm dialog: it only ends the process this page started. */

export interface RunActionResult {
  ok: boolean;
  message: string;
  runId?: string;
}

const id = z.string().regex(/^[\w-]{1,64}$/);
const commandId = z.string().regex(/^[\w:.-]{1,40}$/);
const startSchema = z.object({ sessionId: id, commandId });
const runSchema = z.object({ sessionId: id, runId: id });

const fail = (error: unknown, fallback: string): RunActionResult => ({ ok: false, message: error instanceof Error ? error.message : fallback });
const INVALID: RunActionResult = { ok: false, message: 'The request is not valid' };

export async function startRun(input: { sessionId: string; commandId: string }): Promise<RunActionResult> {
  try {
    await assertLocalRequest();
    const parsed = startSchema.safeParse(input);
    if (!parsed.success) return INVALID;
    const target = await runTarget(parsed.data.sessionId);
    if (!target) return { ok: false, message: 'This session has no folder on disk' };
    const command = detectCommands({ cwd: target.cwd, originCwd: target.origin }).commands.find((item) => item.id === parsed.data.commandId);
    if (!command) return { ok: false, message: `There is no command "${parsed.data.commandId}" in this folder` };
    const run = await runManager().start({ sessionId: parsed.data.sessionId, cwd: target.cwd, command, requestedBy: 'user' });
    return { ok: true, message: `Started ${command.label}`, runId: run.id };
  } catch (error) {
    return fail(error, 'Could not start the command');
  }
}

/** The run must belong to the session in the request: a page cannot touch the runs of another session. */
function owned(sessionId: string, runId: string) {
  const run = runManager().get(runId);
  return run && run.sessionId === sessionId ? run : null;
}

export async function stopRun(input: { sessionId: string; runId: string }): Promise<RunActionResult> {
  try {
    await assertLocalRequest();
    const parsed = runSchema.safeParse(input);
    if (!parsed.success) return INVALID;
    if (!owned(parsed.data.sessionId, parsed.data.runId)) return { ok: false, message: 'That run does not exist' };
    return runManager().stop(parsed.data.runId)
      ? { ok: true, message: 'Stopping the command', runId: parsed.data.runId }
      : { ok: false, message: 'That command is not running' };
  } catch (error) {
    return fail(error, 'Could not stop the command');
  }
}

export async function restartRun(input: { sessionId: string; runId: string }): Promise<RunActionResult> {
  try {
    await assertLocalRequest();
    const parsed = runSchema.safeParse(input);
    if (!parsed.success) return INVALID;
    if (!owned(parsed.data.sessionId, parsed.data.runId)) return { ok: false, message: 'That run does not exist' };
    const run = await runManager().restart(parsed.data.runId);
    return { ok: true, message: 'Restarted the command', runId: run.id };
  } catch (error) {
    return fail(error, 'Could not restart the command');
  }
}

/** The text for the composer after a command failed. The person edits it before it is sent. */
export async function runFailureBlock(input: { sessionId: string; runId: string }): Promise<RunActionResult & { text?: string }> {
  try {
    await assertLocalRequest();
    const parsed = runSchema.safeParse(input);
    if (!parsed.success) return INVALID;
    if (!owned(parsed.data.sessionId, parsed.data.runId)) return { ok: false, message: 'That run does not exist' };
    const text = runManager().failure(parsed.data.runId);
    return text ? { ok: true, message: 'Ready', text } : { ok: false, message: 'That command did not fail' };
  } catch (error) {
    return fail(error, 'Could not read the output');
  }
}
