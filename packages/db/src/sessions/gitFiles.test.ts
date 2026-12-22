import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { gitFilesProbe } from './gitFiles.js';

/** process.env without the git identity and config vars of the calling shell, so only the repo's own config counts. */
const gitEnv = (): NodeJS.ProcessEnv =>
  Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_(AUTHOR_|COMMITTER_|CONFIG_COUNT$|CONFIG_KEY_|CONFIG_VALUE_)/.test(key)));

const FIXED = '2026-06-15T12:00:00Z';
const FIXED_MS = Date.parse(FIXED);

const git = (dir: string, ...args: string[]): void => {
  execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], {
    stdio: 'ignore',
    env: {
      ...gitEnv(),
      // Fixed timestamps: wall-clock races under load made --since/--until and mtime windows flake.
      GIT_AUTHOR_DATE: FIXED,
      GIT_COMMITTER_DATE: FIXED,
    },
  });
};

const touch = (file: string, atMs: number): void => {
  const at = new Date(atMs);
  utimesSync(file, at, at);
};

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    try {
      execFileSync('git', ['-C', dir, 'worktree', 'prune'], { stdio: 'ignore', env: gitEnv() });
    } catch {
      // Best effort before rm.
    }
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('gitFilesProbe', () => {
  it('reads commits and uncommitted files of the main checkout and of a worktree under it', () => {
    const repo = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'acc-gitfiles-')));
    dirs.push(repo);
    git(repo, 'init', '-q', '-b', 'main');
    writeFileSync(path.join(repo, 'old.txt'), 'old\n');
    git(repo, 'add', 'old.txt');
    git(repo, 'commit', '-q', '-m', 'init');

    mkdirSync(path.join(repo, '.worktrees'));
    git(repo, 'worktree', 'add', '-q', '-b', 'feat', path.join(repo, '.worktrees', 'w1'));
    const wt = path.join(repo, '.worktrees', 'w1');
    writeFileSync(path.join(wt, 'made.txt'), 'a\nb\n');
    git(wt, 'add', 'made.txt');
    git(wt, 'commit', '-q', '-m', 'in worktree');
    writeFileSync(path.join(wt, 'made.txt'), 'a\nb\nc\n');
    writeFileSync(path.join(repo, 'fresh.txt'), 'x\n');
    // Pin mtimes inside the session window so the probe does not depend on clock skew or load.
    const sessionStart = FIXED_MS - 5_000;
    const sessionEnd = FIXED_MS + 5_000;
    touch(path.join(wt, 'made.txt'), FIXED_MS + 1_000);
    touch(path.join(repo, 'fresh.txt'), FIXED_MS + 1_000);

    const withCommits = gitFilesProbe({ repo, startMs: sessionStart, endMs: sessionEnd, committed: true });
    const byPath = new Map(withCommits.map((file) => [file.path, file]));
    // Commit (+2) and the uncommitted line (+1) of the same file add up, under the path from the workspace root.
    expect(byPath.get('.worktrees/w1/made.txt')).toMatchObject({ added: 3, removed: 0 });
    expect(byPath.get('fresh.txt')).toMatchObject({ added: null });
    expect(byPath.has('old.txt')).toBe(false);

    // Without a `git commit` in the session only the uncommitted files count.
    const noCommit = gitFilesProbe({ repo, startMs: sessionStart, endMs: sessionEnd, committed: false });
    expect(noCommit.find((file) => file.path === '.worktrees/w1/made.txt')).toMatchObject({ added: 1, removed: 0 });

    // Files written before the session started are not its own.
    expect(gitFilesProbe({ repo, startMs: FIXED_MS + 3_600_000, endMs: FIXED_MS + 3_700_000, committed: false })).toEqual([]);
  });

  it('returns nothing outside a git repository', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'acc-nogit-'));
    dirs.push(dir);
    expect(gitFilesProbe({ repo: dir, startMs: 0, endMs: Date.now(), committed: true })).toEqual([]);
  });
});
