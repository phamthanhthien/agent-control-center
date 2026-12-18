import { detectCommands } from '@acc/acp';
import type { RunActionResult } from '@acc/server/console';
import { runManager, runTarget } from './console-runs.js';

/* Start, stop and restart a command of a session, and the text "Send to agent" puts in the composer. The route has already checked the
 * request. Stopping needs no confirm dialog: it only ends the process this page started. */

const fail = (error: unknown, fallback: string): RunActionResult => ({ ok: false, message: error instanceof Error ? error.message : fallback });

export async function startRun(input: { sessionId: string; commandId: string }): Promise<RunActionResult> {
  try {
    const target = await runTarget(input.sessionId);
    if (!target) return { ok: false, message: 'This session has no folder on disk' };
    const command = detectCommands({ cwd: target.cwd, originCwd: target.origin }).commands.find((item) => item.id === input.commandId);
    if (!command) return { ok: false, message: `There is no command "${input.commandId}" in this folder` };
    const run = await runManager().start({ sessionId: input.sessionId, cwd: target.cwd, command, requestedBy: 'user' });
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
    if (!owned(input.sessionId, input.runId)) return { ok: false, message: 'That run does not exist' };
    return runManager().stop(input.runId)
      ? { ok: true, message: 'Stopping the command', runId: input.runId }
      : { ok: false, message: 'That command is not running' };
  } catch (error) {
    return fail(error, 'Could not stop the command');
  }
}

export async function restartRun(input: { sessionId: string; runId: string }): Promise<RunActionResult> {
  try {
    if (!owned(input.sessionId, input.runId)) return { ok: false, message: 'That run does not exist' };
    const run = await runManager().restart(input.runId);
    return { ok: true, message: 'Restarted the command', runId: run.id };
  } catch (error) {
    return fail(error, 'Could not restart the command');
  }
}

/** The text for the composer after a command failed. The person edits it before it is sent. */
export async function runFailureBlock(input: { sessionId: string; runId: string }): Promise<RunActionResult> {
  try {
    if (!owned(input.sessionId, input.runId)) return { ok: false, message: 'That run does not exist' };
    const text = runManager().failure(input.runId);
    return text ? { ok: true, message: 'Ready', text } : { ok: false, message: 'That command did not fail' };
  } catch (error) {
    return fail(error, 'Could not read the output');
  }
}
