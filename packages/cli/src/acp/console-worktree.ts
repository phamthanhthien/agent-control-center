import { existsSync } from 'node:fs';
import path from 'node:path';
import { WorktreeError, listAccWorktrees, listRepoFiles, mergeWorktree, pathKey, removeWorktree, sharedAcpManager, worktreeStatus } from '@acc/acp';
import { closeDatabase, getSessionWorktree, listSessionWorktrees, openDatabase, setWorktreeState, type AccDatabase, type SessionWorktree } from '@acc/db';
import type { MentionFiles, WorktreeActionResult, WorktreeInfo } from '@acc/server/console';
import { accHome } from '../commands/engine.js';
import { listWorkspaces } from '../hooks/hooks.js';

/* Console, worktree actions (ported from apps/web, features/console/server/actions.ts): keep, merge and discard the worktree of an
 * ended session, remove an orphan worktree, and the file names for the `@` menu. The route has already checked the request. */

function withDb<T>(fn: (db: AccDatabase) => T): T {
  const db = openDatabase(path.join(accHome(), 'acc.db'));
  try {
    return fn(db);
  } finally {
    closeDatabase(db);
  }
}

const fail = (error: unknown, fallback: string): WorktreeActionResult => ({ ok: false, message: error instanceof Error ? error.message : fallback });
const isFailure = (value: unknown): value is WorktreeActionResult => typeof value === 'object' && value !== null && 'ok' in value;

/** A session's worktree for an action: it must exist in the database and must not be running in this server. */
async function endedWorktree(sessionId: string): Promise<{ row: SessionWorktree; repo: string } | WorktreeActionResult> {
  if (sharedAcpManager().get(sessionId)) return { ok: false, message: 'Stop the session first: its agent is still running in that worktree' };
  const row = withDb((db) => getSessionWorktree(db, sessionId));
  if (!row) return { ok: false, message: 'This session has no worktree' };
  const workspace = (await listWorkspaces()).find((item) => item.id === row.workspaceId);
  if (!workspace) return { ok: false, message: 'The workspace of this session is no longer registered' };
  return { row, repo: workspace.path };
}

/** Dirty and ahead/behind of the worktree of a session, for the header and the Cleanup view. Null when there is none. */
export async function readWorktreeInfo(sessionId: string): Promise<WorktreeInfo | null> {
  try {
    if (!existsSync(path.join(accHome(), 'acc.db'))) return null;
    const row = withDb((db) => getSessionWorktree(db, sessionId));
    if (!row) return null;
    const status = await worktreeStatus({ path: row.path, base: row.baseSha || row.baseRef });
    return { path: row.path, baseRef: row.baseRef, baseSha: row.baseSha, state: row.state, ...status, branch: status.branch ?? row.branch };
  } catch {
    return null;
  }
}

/** Keep the worktree and its branch as they are. Only records the decision. */
export async function keepSessionWorktree(sessionId: string): Promise<WorktreeActionResult> {
  try {
    const found = await endedWorktree(sessionId);
    if (isFailure(found)) return found;
    withDb((db) => setWorktreeState(db, found.row.sessionId, 'kept'));
    return { ok: true, message: 'Kept the worktree and its branch' };
  } catch (error) {
    return fail(error, 'Could not keep the worktree');
  }
}

/** Merge the worktree branch into its base branch in the main checkout. A conflict stops the merge and lists the files. */
export async function mergeSessionWorktree(sessionId: string): Promise<WorktreeActionResult> {
  try {
    const found = await endedWorktree(sessionId);
    if (isFailure(found)) return found;
    const { row, repo } = found;
    const status = await worktreeStatus({ path: row.path, base: row.baseSha || row.baseRef });
    const branch = status.branch ?? row.branch;
    if (!branch) return { ok: false, message: 'The worktree is not on a branch, so there is nothing to merge' };
    const result = await mergeWorktree({ repo, branch, base: row.baseRef, worktree: row.path });
    withDb((db) => setWorktreeState(db, row.sessionId, 'merged'));
    const how = result.kind === 'fast-forward' ? 'Fast-forwarded' : result.kind === 'merge' ? 'Merged with a merge commit' : 'Already up to date:';
    return { ok: true, message: `${how} ${branch} into ${row.baseRef}` };
  } catch (error) {
    if (error instanceof WorktreeError) return { ok: false, message: error.message, ...(error.conflicts.length > 0 ? { conflicts: error.conflicts } : {}) };
    return fail(error, 'Could not merge the worktree');
  }
}

/** Remove the worktree folder. Refuses on uncommitted changes unless `discardChanges`. The branch goes too only with `deleteBranch`. */
export async function discardSessionWorktree(input: { sessionId: string; discardChanges?: boolean; deleteBranch?: boolean }): Promise<WorktreeActionResult> {
  try {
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
    return { ok: true, message: input.deleteBranch ? 'Removed the worktree and its branch' : 'Removed the worktree. The branch is still there.' };
  } catch (error) {
    if (error instanceof WorktreeError) return { ok: false, message: error.message };
    return fail(error, 'Could not remove the worktree');
  }
}

/** Remove a worktree folder that has no session (the session failed to start). It must be one git lists under `.worktrees/acc-*`. */
export async function discardOrphanWorktree(input: { workspace: string; path: string; discardChanges?: boolean }): Promise<WorktreeActionResult> {
  try {
    const workspace = (await listWorkspaces()).find((item) => item.id === input.workspace);
    if (!workspace) return { ok: false, message: 'The workspace is not registered' };
    const listed = (await listAccWorktrees(workspace.path)).find((item) => pathKey(item.path) === pathKey(input.path));
    if (!listed) return { ok: false, message: 'That folder is not a worktree ACC created in this repo' };
    if (withDb((db) => listSessionWorktrees(db).some((row) => pathKey(row.path) === pathKey(listed.path))))
      return { ok: false, message: 'A session owns this worktree. Use its Discard action' };
    await removeWorktree({ repo: workspace.path, path: listed.path, force: input.discardChanges === true });
    return { ok: true, message: 'Removed the worktree. Its branch is still there.' };
  } catch (error) {
    if (error instanceof WorktreeError) return { ok: false, message: error.message };
    return fail(error, 'Could not remove the worktree');
  }
}

const MENTION_CACHE_MS = 15_000;
const mentionCache = new Map<string, { at: number; files: string[] }>();

/** File names of the folder a session works in, for the `@` menu of the message box. Names only, never contents. */
export async function listMentionFiles(sessionId: string, query: string): Promise<MentionFiles> {
  try {
    const cwd = withDb(
      (db) =>
        (
          db.$sqlite.prepare("SELECT origin_path AS cwd FROM agent_sessions WHERE id = ? AND source = 'acp'").get(sessionId) as
            { cwd: string | null } | undefined
        )?.cwd ?? null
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
