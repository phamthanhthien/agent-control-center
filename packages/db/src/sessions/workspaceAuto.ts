import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import type { AccDatabase } from '../client.js';

/**
 * Names of the ACC MCP server as clients know it. `agent-control-center` is the current key; `acc` is the key used before
 * the rename and stays in the list so sessions recorded under it still match.
 */
export const ACC_MCP_SERVER_NAMES: readonly string[] = ['agent-control-center', 'acc'];

const WORKTREE_MARKER = '/.git/worktrees/';

function posix(value: string): string {
  return value.replace(/\\/g, '/');
}

/**
 * Top folder of the git repository that holds `start`, or null when there is none. A linked worktree resolves to the main
 * checkout so it never becomes a workspace of its own. The home folder is never a repository root.
 */
export function repoRootOf(start: string, home: string = homedir()): string | null {
  let dir = path.resolve(start);
  for (;;) {
    const dotGit = path.join(dir, '.git');
    try {
      const stat = statSync(dotGit);
      if (stat.isDirectory()) return posix(dir) === posix(path.resolve(home)) ? null : dir;
      if (stat.isFile()) {
        const match = /^gitdir:\s*(.+)$/m.exec(readFileSync(dotGit, 'utf8'));
        const gitDir = match?.[1] ? posix(path.resolve(dir, match[1].trim())) : '';
        const at = gitDir.indexOf(WORKTREE_MARKER);
        const main = at > -1 ? gitDir.slice(0, at) : dir;
        return posix(path.resolve(main)) === posix(path.resolve(home)) ? null : path.resolve(main);
      }
    } catch {
      // No .git here: go up.
    }
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

function sameFolder(a: string, b: string): boolean {
  const left = posix(path.resolve(a));
  const right = posix(path.resolve(b));
  return process.platform === 'win32' || process.platform === 'darwin' ? left.toLowerCase() === right.toLowerCase() : left === right;
}

/**
 * Register a repository the user opened without ever running `acc sync` in it, so its sessions are recorded. The id is the
 * folder name; when another folder already owns that id, a short hash of the path is added. Nothing is written into the repo.
 * Returns the existing row when the path is known.
 */
export function ensureWorkspace(db: AccDatabase, repo: string, now: Date = new Date()): { id: string; path: string; created: boolean } {
  const full = path.resolve(repo);
  const rows = db.$sqlite.prepare('SELECT id, path FROM workspaces').all() as { id: string; path: string }[];
  const known = rows.find((row) => sameFolder(row.path, full));
  if (known) return { id: known.id, path: known.path, created: false };
  const base = path.basename(full) || 'repo';
  const taken = new Set(rows.map((row) => row.id));
  const id = taken.has(base) ? `${base}-${createHash('sha256').update(posix(full)).digest('hex').slice(0, 6)}` : base;
  db.$sqlite
    .prepare("INSERT INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES (?, ?, NULL, 'local', 'hybrid', ?)")
    .run(id, full, now.toISOString());
  return { id, path: full, created: true };
}

/** True when the folder exists and holds a git repository. */
export function isGitRepo(folder: string): boolean {
  return existsSync(folder) && repoRootOf(folder) !== null;
}
