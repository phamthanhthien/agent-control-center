'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { checkCommitMessage, commitFiles, listChanges, revertFile, suggestSubject } from '@acc/acp';
import { assertLocalRequest } from '@/lib/server/local';
import { readChanges, resolveTarget } from './changes';

/* The two actions of the Changes panel that write, and the commit message suggestion. Every one starts with the local-origin
 * check, validates its input, and refuses while the agent is in the middle of a turn (it may be writing the same files). */

export interface ChangeActionResult {
  ok: boolean;
  message: string;
  /** What commitlint (or the built-in check) objected to, one line each. Set when the message was refused. */
  errors?: string[];
  /** Which check ran on the message. */
  checkedBy?: 'commitlint' | 'built-in';
  sha?: string;
}

const idSchema = z.string().regex(/^[\w-]{1,64}$/);
const pathSchema = z.string().min(1).max(1024);
const revertSchema = z.object({ sessionId: idSchema, path: pathSchema });
const commitSchema = z.object({ sessionId: idSchema, paths: z.array(pathSchema).min(1).max(2000), message: z.string().min(1).max(10_000) });
const suggestSchema = z.object({ sessionId: idSchema, paths: z.array(pathSchema).max(2000) });

const fail = (error: unknown, fallback: string): ChangeActionResult => ({ ok: false, message: error instanceof Error ? error.message : fallback });

/** The current list when the session may be changed now; otherwise the reason it may not. */
async function open(sessionId: string): Promise<{ files: Awaited<ReturnType<typeof readChanges>> & { ok: true } } | ChangeActionResult> {
  const current = await readChanges(sessionId);
  if (!current.ok) return { ok: false, message: current.message };
  if (current.data.busy) return { ok: false, message: 'The agent is working on a turn. Wait for it to finish, or cancel the turn first.' };
  return { files: current };
}

/** Put one file back to what it was at the base of the diff. Refused for a file that had changes before the session started. */
export async function revertChange(input: { sessionId: string; path: string }): Promise<ChangeActionResult> {
  try {
    await assertLocalRequest();
    const parsed = revertSchema.safeParse(input);
    if (!parsed.success) return { ok: false, message: 'The request is not valid' };
    const state = await open(parsed.data.sessionId);
    if ('ok' in state) return state;
    const file = state.files.data.files.find((item) => item.path === parsed.data.path);
    if (!file) return { ok: false, message: `${parsed.data.path} has no changes` };
    if (file.wasDirty)
      return {
        ok: false,
        message: `${file.path} already had changes before the session started. Reverting it would also discard yours, so ACC leaves it to you.`,
      };
    const found = resolveTarget(parsed.data.sessionId)!;
    const done = await revertFile({ cwd: found.target.ctx.cwd, base: found.target.base, path: parsed.data.path });
    revalidatePath('/console');
    return { ok: true, message: done.action === 'removed' ? `Removed ${done.path}` : `Restored ${done.path}` };
  } catch (error) {
    return fail(error, 'Could not revert the file');
  }
}

/** Commit the selected files in the session folder. The message is checked first; a refused message commits nothing. */
export async function commitChanges(input: { sessionId: string; paths: string[]; message: string }): Promise<ChangeActionResult> {
  try {
    await assertLocalRequest();
    const parsed = commitSchema.safeParse(input);
    if (!parsed.success) return { ok: false, message: 'The request is not valid' };
    const state = await open(parsed.data.sessionId);
    if ('ok' in state) return state;
    const found = resolveTarget(parsed.data.sessionId)!;
    const check = await checkCommitMessage({ cwd: found.target.ctx.cwd, message: parsed.data.message });
    if (!check.ok) return { ok: false, message: 'The commit message was refused', errors: check.errors, checkedBy: check.source };
    const result = await commitFiles({ cwd: found.target.ctx.cwd, paths: parsed.data.paths, message: parsed.data.message, checked: true });
    revalidatePath('/console');
    return { ok: true, message: `Committed ${result.sha.slice(0, 8)}: ${result.subject}`, sha: result.sha, checkedBy: check.source };
  } catch (error) {
    // A failing git hook lands here with the hook's own output as the message.
    return fail(error, 'Could not commit');
  }
}

/** A Conventional Commit subject in Sentence case for the selected files. Empty when nothing is selected. */
export async function suggestCommit(input: { sessionId: string; paths: string[] }): Promise<{ subject: string }> {
  // A request from another host throws here, like `readWorktreeInfo`; any other failure reads as "no suggestion".
  await assertLocalRequest();
  try {
    const parsed = suggestSchema.safeParse(input);
    if (!parsed.success) return { subject: '' };
    const found = resolveTarget(parsed.data.sessionId);
    if (!found) return { subject: '' };
    const picked = new Set(parsed.data.paths);
    const { files } = await listChanges({ cwd: found.target.ctx.cwd, base: found.target.base });
    return { subject: suggestSubject(files.filter((file) => picked.has(file.path))) };
  } catch {
    return { subject: '' };
  }
}
