import { existsSync, lstatSync, readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Path of the repo-local exclude file (`info/exclude`) for `repo`.
 *
 * In a linked worktree `.git` is a file (`gitdir: …`), not a directory, and `info/exclude` lives in the
 * common git dir. Callers must not join `repo/.git/info/exclude` themselves.
 *
 * Returns null when `repo` is not a git working tree (no `.git`).
 */
export function resolveGitExcludePath(repo: string): string | null {
  const dotGit = path.join(repo, '.git');
  try {
    const stat = lstatSync(dotGit);
    if (stat.isDirectory()) return path.join(dotGit, 'info', 'exclude');
    if (!stat.isFile()) return null;
    const match = /^gitdir:\s*(.+)$/m.exec(readFileSync(dotGit, 'utf8'));
    if (!match?.[1]) return null;
    const gitDir = path.resolve(repo, match[1].trim());
    // A worktree gitdir points at `.git/worktrees/<name>`; the exclude file is in the common dir.
    const commonFile = path.join(gitDir, 'commondir');
    if (existsSync(commonFile)) {
      const common = path.resolve(gitDir, readFileSync(commonFile, 'utf8').trim());
      return path.join(common, 'info', 'exclude');
    }
    return path.join(gitDir, 'info', 'exclude');
  } catch {
    return null;
  }
}
