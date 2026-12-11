import path from 'node:path';
import { git, lines } from './worktree.js';

/*
 * What the new-session form and the session list show about a folder: its branch, how many files changed, how far it is from its
 * remote, and the worktrees of its repository. Read-only git, run with execFile through the same `git` helper as the worktrees.
 */

export interface RepoInfo {
  /** The folder is inside a git work tree. */
  isRepo: boolean;
  /** Checked-out branch; null on a detached HEAD or outside a repository. */
  branch: string | null;
  /** Files with uncommitted changes, untracked ones included. */
  dirty: number;
  /** Commits ahead of and behind the upstream branch. Null when the branch has no upstream. */
  ahead: number | null;
  behind: number | null;
  upstream: string | null;
}

const NONE: RepoInfo = { isRepo: false, branch: null, dirty: 0, ahead: null, behind: null, upstream: null };

export async function repoInfo(dir: string): Promise<RepoInfo> {
  try {
    const status = lines(await git(dir, ['status', '--porcelain=v1', '--branch', '--untracked-files=normal']));
    const head = status.find((line) => line.startsWith('## ')) ?? '';
    return { ...parseBranchLine(head), isRepo: true, dirty: status.filter((line) => !line.startsWith('## ')).length };
  } catch {
    return NONE;
  }
}

/** Reads the `## main...origin/main [ahead 1, behind 2]` line of `git status --branch`. */
export function parseBranchLine(line: string): Pick<RepoInfo, 'branch' | 'upstream' | 'ahead' | 'behind'> {
  const text = line.replace(/^## /, '');
  if (text.startsWith('HEAD (no branch)')) return { branch: null, upstream: null, ahead: null, behind: null };
  const initial = /^No commits yet on (.+)$/.exec(text);
  if (initial) return { branch: initial[1]!, upstream: null, ahead: null, behind: null };
  // `branch...upstream [ahead 1, behind 2]`. Plain string parsing: no backtracking on long input.
  let head = text;
  let detail = '';
  const bracket = text.indexOf(' [');
  if (bracket > 0 && text.endsWith(']') && text.length - 1 > bracket + 2) {
    detail = text.slice(bracket + 2, -1);
    head = text.slice(0, bracket);
  }
  const dots = head.indexOf('...');
  const tail = dots > 0 ? head.slice(dots + 3) : '';
  const upstream = dots > 0 && tail.length > 0 && !/\s/.test(tail) ? tail : null;
  const branch = upstream ? head.slice(0, dots) : head;
  if (!branch) return { branch: null, upstream: null, ahead: null, behind: null };
  if (!upstream) return { branch, upstream: null, ahead: null, behind: null };
  return {
    branch,
    upstream,
    ahead: Number(/ahead (\d+)/.exec(detail)?.[1] ?? 0),
    behind: Number(/behind (\d+)/.exec(detail)?.[1] ?? 0),
  };
}

export interface RepoWorktree {
  path: string;
  branch: string | null;
  /** The main checkout of the repository, not a linked worktree. */
  main: boolean;
}

/** Every worktree of the repository of `dir`, the main checkout first. */
export async function listWorktrees(dir: string): Promise<RepoWorktree[]> {
  try {
    const found: RepoWorktree[] = [];
    for (const block of (await git(dir, ['worktree', 'list', '--porcelain'])).split(/\r?\n\r?\n/)) {
      const entry = lines(block);
      const folder = entry.find((line) => line.startsWith('worktree '))?.slice('worktree '.length);
      if (!folder || entry.includes('bare')) continue;
      const branch =
        entry
          .find((line) => line.startsWith('branch '))
          ?.slice('branch '.length)
          .replace(/^refs\/heads\//, '') ?? null;
      found.push({ path: path.resolve(folder), branch, main: found.length === 0 });
    }
    return found;
  } catch {
    return [];
  }
}

/** Local branch names, the current one first. */
export async function listBranches(dir: string): Promise<string[]> {
  try {
    const names = lines(await git(dir, ['for-each-ref', '--format=%(refname:short)', 'refs/heads']));
    const current = (await git(dir, ['branch', '--show-current']).catch(() => '')).trim();
    return current ? [current, ...names.filter((name) => name !== current)] : names;
  } catch {
    return [];
  }
}

/** Tracked and untracked (not ignored) files of the repository of `dir`, relative to `dir`. Cut at `limit` files. */
export async function listRepoFiles(dir: string, limit = 20_000): Promise<string[]> {
  try {
    const out = await git(dir, ['ls-files', '-co', '--exclude-standard']);
    return lines(out).slice(0, limit);
  } catch {
    return [];
  }
}
