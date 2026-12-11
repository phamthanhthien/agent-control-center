import { execFile } from 'node:child_process';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { trimTrailingSeparators } from '@acc/core';

/*
 * Git worktrees for agent sessions. Small functions over `git`, run with execFile (no shell, so a branch name or a path is
 * never parsed as a command line). Nothing here removes a worktree or a branch unless the caller asks for exactly that.
 */

const run = promisify(execFile);

/** Raised for a git failure the person can act on; the message is shown as it is. */
export class WorktreeError extends Error {
  constructor(
    message: string,
    /** Files in conflict, when a merge stopped. */
    readonly conflicts: string[] = []
  ) {
    super(message);
    this.name = 'WorktreeError';
  }
}

/** Run git in `cwd` and return stdout. A failure becomes a `WorktreeError` carrying git's own message. */
export async function git(cwd: string, args: string[]): Promise<string> {
  try {
    const { stdout } = await run('git', args, { cwd, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
    return stdout;
  } catch (error) {
    const e = error as { stderr?: string; message?: string };
    throw new WorktreeError((e.stderr ?? '').trim() || e.message || `git ${args[0]} failed`);
  }
}

/** Git prints `\n`, but a Windows git with `core.autocrlf` or a wrapped output can end lines with `\r\n`. */
export const lines = (text: string): string[] => text.split(/\r?\n/).filter(Boolean);

/** Worktree folder of a session: `<repo>/.worktrees/acc-<shortid>`. */
export function worktreePath(repo: string, sessionKey: string, p: Pick<typeof path, 'join'> = path): string {
  return p.join(
    repo,
    '.worktrees',
    `acc-${sessionKey
      .replace(/[^a-zA-Z0-9]/g, '')
      .slice(0, 8)
      .toLowerCase()}`
  );
}

export async function repoRoot(cwd: string): Promise<string> {
  // `.native` also expands Windows 8.3 short names (RUNNER~1), which the plain JS realpath leaves as they are.
  return realpathSync.native((await git(cwd, ['rev-parse', '--show-toplevel'])).trim());
}

/** What HEAD points at: a branch name when on a branch, otherwise the commit. */
export async function currentRef(repo: string): Promise<{ ref: string; sha: string; branch: string | null }> {
  const sha = (await git(repo, ['rev-parse', 'HEAD'])).trim();
  const branch = (await git(repo, ['branch', '--show-current'])).trim() || null;
  return { ref: branch ?? sha, sha, branch };
}

export async function isValidBranchName(repo: string, name: string): Promise<boolean> {
  if (!name || name.startsWith('-')) return false;
  try {
    await git(repo, ['check-ref-format', '--branch', name]);
    return true;
  } catch {
    return false;
  }
}

async function branchExists(repo: string, name: string): Promise<boolean> {
  try {
    await git(repo, ['show-ref', '--verify', '--quiet', `refs/heads/${name}`]);
    return true;
  } catch {
    return false;
  }
}

/** Keep `.worktrees/` out of `git status` of the main checkout, through the repo-local exclude file (never `.gitignore`). */
async function excludeWorktreeFolder(repo: string): Promise<void> {
  try {
    await git(repo, ['check-ignore', '-q', '.worktrees/x']);
    return;
  } catch {
    // Not ignored yet.
  }
  const file = path.resolve(repo, (await git(repo, ['rev-parse', '--git-path', 'info/exclude'])).trim());
  mkdirSync(path.dirname(file), { recursive: true });
  const old = existsSync(file) ? readFileSync(file, 'utf8') : '';
  appendFileSync(file, `${old && !old.endsWith('\n') ? '\n' : ''}/.worktrees/\n`);
}

export interface CreatedWorktree {
  path: string;
  branch: string;
  /** What the person asked to branch from, as written (a branch, a tag or a sha). */
  baseRef: string;
  /** The commit the worktree started from. */
  baseSha: string;
}

/** `git worktree add -b <branch> <path> <base>`. Fails when the branch exists or the base does not resolve. */
export async function createWorktree(input: { repo: string; sessionKey: string; branch: string; base?: string }): Promise<CreatedWorktree> {
  const repo = await repoRoot(input.repo);
  if (!(await isValidBranchName(repo, input.branch))) throw new WorktreeError(`"${input.branch}" is not a valid branch name`);
  if (await branchExists(repo, input.branch)) throw new WorktreeError(`The branch "${input.branch}" already exists. Pick another name.`);
  const head = await currentRef(repo);
  const baseRef = input.base?.trim() || head.ref;
  if (baseRef.startsWith('-')) throw new WorktreeError(`"${baseRef}" is not a valid base`);
  let baseSha: string;
  try {
    baseSha = (await git(repo, ['rev-parse', '--verify', `${baseRef}^{commit}`])).trim();
  } catch {
    throw new WorktreeError(`The base "${baseRef}" does not exist in this repository`);
  }
  const target = worktreePath(repo, input.sessionKey);
  if (existsSync(/*turbopackIgnore: true*/ target)) throw new WorktreeError(`${target} already exists`);
  await excludeWorktreeFolder(repo);
  await git(repo, ['worktree', 'add', '-b', input.branch, target, baseSha]);
  return { path: realpathSync.native(target), branch: input.branch, baseRef, baseSha };
}

export interface WorktreeStatus {
  exists: boolean;
  /** Branch checked out in the worktree, or null when detached or gone. */
  branch: string | null;
  /** Uncommitted changes, untracked files included. */
  dirty: boolean;
  changed: string[];
  /** Commits on the worktree branch that its base does not have, and the other way round. */
  ahead: number;
  behind: number;
}

/** Dirty and ahead/behind of a worktree against its base (a branch or a commit). */
export async function worktreeStatus(input: { path: string; base: string }): Promise<WorktreeStatus> {
  if (!existsSync(input.path)) return { exists: false, branch: null, dirty: false, changed: [], ahead: 0, behind: 0 };
  const status = lines(await git(input.path, ['status', '--porcelain']));
  let ahead = 0;
  let behind = 0;
  try {
    const [b, a] = (await git(input.path, ['rev-list', '--left-right', '--count', `${input.base}...HEAD`])).trim().split(/\s+/).map(Number);
    behind = b ?? 0;
    ahead = a ?? 0;
  } catch {
    // The base is gone (a deleted branch): ahead and behind are unknown, reported as zero.
  }
  const branch = (await git(input.path, ['branch', '--show-current'])).trim() || null;
  return { exists: true, branch, dirty: status.length > 0, changed: status.map((line) => line.slice(3).replace(/\\/g, '/')), ahead, behind };
}

export interface MergeResult {
  /** `fast-forward`, `merge` (a merge commit) or `up-to-date`. */
  kind: 'fast-forward' | 'merge' | 'up-to-date';
  head: string;
}

/**
 * A merge commit needs a committer identity. When git cannot work one out (no user.name/user.email, a fresh CI machine), pass
 * a throwaway one for this command only; a configured identity is never overridden and nothing is written to any config.
 */
export async function identityFallback(repo: string): Promise<string[]> {
  try {
    await git(repo, ['var', 'GIT_COMMITTER_IDENT']);
    return [];
  } catch {
    return ['-c', 'user.name=ACC', '-c', 'user.email=acc@localhost'];
  }
}

/**
 * Merge the worktree branch into the base branch in the main checkout. Refuses when the main checkout is not on the base
 * branch or has uncommitted changes, and when the worktree has uncommitted changes (they would stay out of the merge). On a
 * conflict the merge is aborted so the checkout is as it was, and the conflicting files are returned in the error: nothing
 * is resolved on the person's behalf.
 */
export async function mergeWorktree(input: { repo: string; branch: string; base: string; worktree?: string }): Promise<MergeResult> {
  const repo = await repoRoot(input.repo);
  const head = await currentRef(repo);
  if (head.branch !== input.base)
    throw new WorktreeError(`The main checkout is on ${head.branch ?? 'a detached HEAD'}, not on ${input.base}. Check out ${input.base} first.`);
  if (lines(await git(repo, ['status', '--porcelain', '--untracked-files=no'])).length > 0)
    throw new WorktreeError('The main checkout has uncommitted changes. Commit or stash them, then merge.');
  if (input.worktree && (await worktreeStatus({ path: input.worktree, base: input.base })).dirty)
    throw new WorktreeError('The worktree has uncommitted changes. Commit them in the worktree first, or they stay out of the merge.');
  const before = head.sha;
  try {
    await git(repo, [...(await identityFallback(repo)), 'merge', '--no-edit', input.branch]);
  } catch (error) {
    const conflicts = lines(await git(repo, ['diff', '--name-only', '--diff-filter=U']).catch(() => ''));
    if (conflicts.length > 0) {
      await git(repo, ['merge', '--abort']).catch(() => undefined);
      throw new WorktreeError(`Merge stopped: ${conflicts.length} file${conflicts.length === 1 ? '' : 's'} in conflict. Nothing was changed.`, conflicts);
    }
    await git(repo, ['merge', '--abort']).catch(() => undefined);
    throw error;
  }
  const after = (await git(repo, ['rev-parse', 'HEAD'])).trim();
  if (after === before) return { kind: 'up-to-date', head: after };
  const parents = lines(await git(repo, ['rev-list', '--parents', '-n', '1', after]))[0]!.split(' ').length - 1;
  return { kind: parents > 1 ? 'merge' : 'fast-forward', head: after };
}

/**
 * Remove the worktree folder and, when asked, its branch. Refuses on uncommitted changes unless `force`. The branch is only
 * deleted with `deleteBranch`, and always with a plain `-D` after the worktree is gone, so unmerged work is lost only when the
 * caller said so.
 */
export async function removeWorktree(input: { repo: string; path: string; branch?: string; force?: boolean; deleteBranch?: boolean }): Promise<void> {
  const repo = await repoRoot(input.repo);
  if (existsSync(input.path)) {
    const status = await worktreeStatus({ path: input.path, base: 'HEAD' });
    if (status.dirty && !input.force)
      throw new WorktreeError(
        `The worktree has ${status.changed.length} uncommitted change${status.changed.length === 1 ? '' : 's'}. Tick "discard uncommitted changes" to remove it anyway.`
      );
    await git(repo, ['worktree', 'remove', ...(input.force ? ['--force'] : []), input.path]);
  } else {
    await git(repo, ['worktree', 'prune']);
  }
  if (input.deleteBranch && input.branch && (await branchExists(repo, input.branch))) await git(repo, ['branch', '-D', input.branch]);
}

export interface ListedWorktree {
  path: string;
  branch: string | null;
}

/** Key to compare two folder paths: resolved, and lower-cased on Windows where the file system ignores case. */
export function pathKey(value: string, platform: NodeJS.Platform = process.platform): string {
  const resolved = trimTrailingSeparators((platform === 'win32' ? path.win32 : path.posix).resolve(value));
  return platform === 'win32' ? resolved.toLowerCase() : resolved;
}

/** Worktrees git lists for the repo that live in `<repo>/.worktrees/acc-*`, the folders ACC creates. */
export async function listAccWorktrees(repoPath: string): Promise<ListedWorktree[]> {
  const repo = await repoRoot(repoPath);
  const root = pathKey(path.join(repo, '.worktrees'));
  const found: ListedWorktree[] = [];
  for (const block of (await git(repo, ['worktree', 'list', '--porcelain'])).split(/\r?\n\r?\n/)) {
    const entry = lines(block);
    const dir = entry.find((line) => line.startsWith('worktree '))?.slice('worktree '.length);
    if (!dir) continue;
    const key = pathKey(dir);
    if (path.dirname(key) !== root || !path.basename(key).startsWith('acc-')) continue;
    const branch =
      entry
        .find((line) => line.startsWith('branch '))
        ?.slice('branch '.length)
        .replace(/^refs\/heads\//, '') ?? null;
    // Git prints forward slashes on Windows; callers compare with path.join, so hand back the native form.
    found.push({ path: path.resolve(dir), branch });
  }
  return found;
}

export interface WorktreeConfig {
  copy: string[];
  setup: string | null;
}

/** `.acc/worktree.json` of the repo: `{ "copy": [".env.local"], "setup": "npm ci" }`. A missing or broken file means no setup. */
export function readWorktreeConfig(repo: string): WorktreeConfig {
  try {
    const raw = JSON.parse(readFileSync(path.join(repo, '.acc', 'worktree.json'), 'utf8')) as { copy?: unknown; setup?: unknown };
    return {
      copy: Array.isArray(raw.copy) ? raw.copy.filter((item): item is string => typeof item === 'string' && item.length > 0) : [],
      setup: typeof raw.setup === 'string' && raw.setup.trim() ? raw.setup.trim() : null,
    };
  } catch {
    return { copy: [], setup: null };
  }
}

/** True when `target` is `root` or lies below it. `p` is `path.win32` in tests. */
export function isInsideDir(root: string, target: string, p: Pick<typeof path, 'relative' | 'isAbsolute'> = path): boolean {
  const rel = p.relative(root, target);
  return rel === '' || (!rel.startsWith('..') && !p.isAbsolute(rel));
}

/** Copy the listed files from the repo into the worktree. A path outside the repo or a missing file is skipped. Returns what was copied. */
export function copyIntoWorktree(repo: string, worktree: string, files: string[]): string[] {
  const done: string[] = [];
  for (const file of files) {
    const from = path.resolve(repo, file);
    const to = path.resolve(worktree, file);
    if (!isInsideDir(repo, from) || !isInsideDir(worktree, to) || !existsSync(from)) continue;
    mkdirSync(path.dirname(to), { recursive: true });
    copyFileSync(from, to);
    done.push(file);
  }
  return done;
}

/**
 * Run the `setup` command of the repo config in the worktree. The command is the person's own line from their own repo file, so
 * it goes to the shell like a package script; output is handed to `onOutput` as it arrives. Resolves with the exit code.
 */
export function runSetup(command: string, cwd: string, onOutput: (text: string) => void): Promise<number> {
  return new Promise((resolve) => {
    const child = execFile(command, { cwd, shell: true, maxBuffer: 16 * 1024 * 1024, timeout: 10 * 60_000 }, () => undefined);
    child.stdout?.on('data', (chunk: Buffer) => onOutput(chunk.toString('utf8')));
    child.stderr?.on('data', (chunk: Buffer) => onOutput(chunk.toString('utf8')));
    child.once('error', (error) => {
      onOutput(error.message);
      resolve(1);
    });
    child.once('close', (code) => resolve(code ?? 1));
  });
}
