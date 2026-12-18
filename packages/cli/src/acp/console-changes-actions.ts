import { checkCommitMessage, commitFiles, listChanges, revertFile, suggestSubject } from '@acc/acp';
import type { ChangeActionResult } from '@acc/server/console';
import { readChanges, resolveTarget } from './console-changes.js';

/* Console, Changes panel: the two actions that write, and the commit message suggestion. The route has already checked the
 * request body. Each action refuses while the agent is in the middle of a turn (it may be writing the same files). */

const fail = (error: unknown, fallback: string): ChangeActionResult => ({ ok: false, message: error instanceof Error ? error.message : fallback });

type Open = { ok: true; files: Awaited<ReturnType<typeof readChanges>> & { ok: true } } | { ok: false; result: ChangeActionResult };

/** The current list when the session may be changed now; otherwise the reason it may not. */
async function open(sessionId: string): Promise<Open> {
  const current = await readChanges(sessionId);
  if (!current.ok) return { ok: false, result: { ok: false, message: current.message } };
  if (current.data.busy)
    return { ok: false, result: { ok: false, message: 'The agent is working on a turn. Wait for it to finish, or cancel the turn first.' } };
  return { ok: true, files: current };
}

/** Put one file back to what it was at the base of the diff. Refused for a file that had changes before the session started. */
export async function revertChange(input: { sessionId: string; path: string }): Promise<ChangeActionResult> {
  try {
    const state = await open(input.sessionId);
    if (!state.ok) return state.result;
    const file = state.files.data.files.find((item) => item.path === input.path);
    if (!file) return { ok: false, message: `${input.path} has no changes` };
    if (file.wasDirty)
      return {
        ok: false,
        message: `${file.path} already had changes before the session started. Reverting it would also discard yours, so ACC leaves it to you.`,
      };
    const found = resolveTarget(input.sessionId)!;
    const done = await revertFile({ cwd: found.target.ctx.cwd, base: found.target.base, path: input.path });
    return { ok: true, message: done.action === 'removed' ? `Removed ${done.path}` : `Restored ${done.path}` };
  } catch (error) {
    return fail(error, 'Could not revert the file');
  }
}

/** Commit the selected files in the session folder. The message is checked first; a refused message commits nothing. */
export async function commitChanges(input: { sessionId: string; paths: string[]; message: string }): Promise<ChangeActionResult> {
  try {
    const state = await open(input.sessionId);
    if (!state.ok) return state.result;
    const found = resolveTarget(input.sessionId)!;
    const check = await checkCommitMessage({ cwd: found.target.ctx.cwd, message: input.message });
    if (!check.ok) return { ok: false, message: 'The commit message was refused', errors: check.errors, checkedBy: check.source };
    const result = await commitFiles({ cwd: found.target.ctx.cwd, paths: input.paths, message: input.message, checked: true });
    return { ok: true, message: `Committed ${result.sha.slice(0, 8)}: ${result.subject}`, sha: result.sha, checkedBy: check.source };
  } catch (error) {
    // A failing git hook lands here with the hook's own output as the message.
    return fail(error, 'Could not commit');
  }
}

/** A Conventional Commit subject in Sentence case for the selected files. Empty when nothing is selected. */
export async function suggestCommit(input: { sessionId: string; paths: string[] }): Promise<{ subject: string }> {
  try {
    const found = resolveTarget(input.sessionId);
    if (!found) return { subject: '' };
    const picked = new Set(input.paths);
    const { files } = await listChanges({ cwd: found.target.ctx.cwd, base: found.target.base });
    return { subject: suggestSubject(files.filter((file) => picked.has(file.path))) };
  } catch {
    return { subject: '' };
  }
}
