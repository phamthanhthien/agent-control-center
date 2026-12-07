import { execFileSync } from 'node:child_process';
import { realpathSync, statSync } from 'node:fs';
import path from 'node:path';

/**
 * Files a session changed through the shell (`sed -i`, heredocs, python writes, `git commit`), which no editor hook
 * reports. They are read back from git at the end of a turn: the commits made inside the session window plus the
 * uncommitted changes touched inside it, in every worktree of the workspace (the agent often works in a worktree while
 * the session's own folder is the main checkout).
 */
export interface GitFile {
  /** Path from the workspace root, the same form the editor hooks store (`.worktrees/<name>/src/a.ts`). */
  path: string;
  added: number | null;
  removed: number | null;
  /** Epoch ms of the commit or of the last write. */
  at: number;
}

export interface GitFilesQuery {
  /** Workspace root (the main checkout). */
  repo: string;
  startMs: number;
  endMs: number;
  /** The session ran `git commit` (or merge, rebase, cherry-pick): only then are commits in the window its own. */
  committed: boolean;
}

export type GitFilesProbe = (query: GitFilesQuery) => GitFile[];

const GIT_TIMEOUT_MS = 3000;
const MAX_WORKTREES = 8;
const MAX_FILES = 200;
/** Clock skew and the gap between the last hook and the file write or commit. */
const SLACK_MS = 60_000;

function git(dir: string, args: string[]): string | null {
  try {
    return execFileSync('git', ['-C', dir, '-c', 'core.quotepath=off', ...args], {
      encoding: 'utf8',
      timeout: GIT_TIMEOUT_MS,
      maxBuffer: 8 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    return null;
  }
}

function toPosix(value: string): string {
  return value.replace(/\\/g, '/');
}

/** The workspace root first, then every other worktree of the repository. */
export function worktreesOf(repo: string): string[] {
  const out = git(repo, ['worktree', 'list', '--porcelain']);
  const dirs: string[] = [];
  for (const line of (out ?? '').split('\n')) if (line.startsWith('worktree ')) dirs.push(line.slice('worktree '.length).trim());
  const rest = dirs.filter((dir) => real(dir) !== real(repo));
  return [repo, ...rest].slice(0, MAX_WORKTREES);
}

/** Prefix that turns a path inside `dir` into a path from the workspace root. */
function real(dir: string): string {
  try {
    // `.native` expands Windows 8.3 short names (RUNNER~1) so a temp path and the long path git prints compare equal.
    return realpathSync.native(dir);
  } catch {
    return path.resolve(dir);
  }
}

function prefixOf(repo: string, dir: string): string {
  // git prints real paths (`/private/tmp` on macOS), the workspace path may be a link to one.
  const rel = toPosix(path.relative(real(repo), real(dir)));
  if (rel === '') return '';
  if (!rel.startsWith('../') && rel !== '..' && !path.isAbsolute(rel)) return `${rel}/`;
  return `${path.basename(dir)}/`;
}

function count(value: string | undefined): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

export const gitFilesProbe: GitFilesProbe = ({ repo, startMs, endMs, committed }) => {
  const found = new Map<string, GitFile>();
  const seenCommits = new Set<string>();
  const add = (file: string, added: number | null, removed: number | null, at: number): void => {
    const prev = found.get(file);
    if (prev) {
      prev.added = prev.added === null && added === null ? null : (prev.added ?? 0) + (added ?? 0);
      prev.removed = prev.removed === null && removed === null ? null : (prev.removed ?? 0) + (removed ?? 0);
      prev.at = Math.max(prev.at, at);
    } else if (found.size < MAX_FILES) found.set(file, { path: file, added, removed, at });
  };
  const since = new Date(startMs - SLACK_MS).toISOString();
  const until = new Date(endMs + SLACK_MS).toISOString();
  // Linked worktrees first: after a merge their commits are also reachable from the main checkout, and the worktree is
  // where the agent really worked.
  const dirs = worktreesOf(repo);
  const ordered = [...dirs.slice(1), dirs[0] as string];
  for (const dir of ordered) {
    const prefix = prefixOf(repo, dir);
    if (committed) {
      const log = git(dir, ['log', 'HEAD', '--no-merges', '--no-renames', `--since=${since}`, `--until=${until}`, '--format=@%H %ct', '--numstat']);
      let skip = false;
      let at = 0;
      for (const line of (log ?? '').split('\n')) {
        if (line.startsWith('@')) {
          const [hash = '', stamp = '0'] = line.slice(1).split(' ');
          skip = seenCommits.has(hash);
          seenCommits.add(hash);
          at = Number(stamp) * 1000;
          continue;
        }
        if (skip || !line.includes('\t')) continue;
        const [a, r, ...rest] = line.split('\t');
        add(prefix + rest.join('\t'), a === '-' ? null : count(a), r === '-' ? null : count(r), at);
      }
    }
    const lo = startMs - SLACK_MS;
    const hi = endMs + SLACK_MS;
    const touched = (file: string): number | null => {
      try {
        const mtime = statSync(path.join(dir, file)).mtimeMs;
        return mtime >= lo && mtime <= hi ? mtime : null;
      } catch {
        return null;
      }
    };
    const diff = git(dir, ['diff', 'HEAD', '--numstat', '--no-renames']);
    for (const line of (diff ?? '').split('\n')) {
      if (!line.includes('\t')) continue;
      const [a, r, ...rest] = line.split('\t');
      const file = rest.join('\t');
      const at = touched(file);
      if (at !== null) add(prefix + file, a === '-' ? null : count(a), r === '-' ? null : count(r), at);
    }
    const untracked = git(dir, ['ls-files', '--others', '--exclude-standard']);
    for (const file of (untracked ?? '').split('\n')) {
      if (!file) continue;
      const at = touched(file);
      if (at !== null) add(prefix + file, null, null, at);
    }
  }
  return [...found.values()];
};
