import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { gitFilesProbe } from './gitFiles.js';

/** process.env without the git identity and config vars of the calling shell, so only the repo's own config counts. */
const gitEnv = (): NodeJS.ProcessEnv =>
  Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_(AUTHOR_|COMMITTER_|CONFIG_COUNT$|CONFIG_KEY_|CONFIG_VALUE_)/.test(key)));

const git = (dir: string, ...args: string[]): void => {
  execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { stdio: 'ignore', env: gitEnv() });
};

describe('gitFilesProbe', () => {
  it('reads commits and uncommitted files of the main checkout and of a worktree under it', () => {
    const repo = mkdtempSync(path.join(tmpdir(), 'acc-gitfiles-'));
    git(repo, 'init', '-q', '-b', 'main');
    writeFileSync(path.join(repo, 'old.txt'), 'old\n');
    git(repo, 'add', 'old.txt');
    git(repo, 'commit', '-q', '-m', 'init');
    const start = Date.now() - 1000;
    mkdirSync(path.join(repo, '.worktrees'));
    git(repo, 'worktree', 'add', '-q', '-b', 'feat', path.join(repo, '.worktrees', 'w1'));
    const wt = path.join(repo, '.worktrees', 'w1');
    writeFileSync(path.join(wt, 'made.txt'), 'a\nb\n');
    git(wt, 'add', 'made.txt');
    git(wt, 'commit', '-q', '-m', 'in worktree');
    writeFileSync(path.join(wt, 'made.txt'), 'a\nb\nc\n');
    writeFileSync(path.join(repo, 'fresh.txt'), 'x\n');
    const end = Date.now() + 1000;

    const withCommits = gitFilesProbe({ repo, startMs: start, endMs: end, committed: true });
    const byPath = new Map(withCommits.map((file) => [file.path, file]));
    // Commit (+2) and the uncommitted line (+1) of the same file add up, under the path from the workspace root.
    expect(byPath.get('.worktrees/w1/made.txt')).toMatchObject({ added: 3, removed: 0 });
    expect(byPath.get('fresh.txt')).toMatchObject({ added: null });
    expect(byPath.has('old.txt')).toBe(false);

    // Without a `git commit` in the session only the uncommitted files count.
    const noCommit = gitFilesProbe({ repo, startMs: start, endMs: end, committed: false });
    expect(noCommit.find((file) => file.path === '.worktrees/w1/made.txt')).toMatchObject({ added: 1, removed: 0 });

    // Files written before the session started are not its own.
    expect(gitFilesProbe({ repo, startMs: Date.now() + 3_600_000, endMs: Date.now() + 3_700_000, committed: false })).toEqual([]);
  });

  it('returns nothing outside a git repository', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'acc-nogit-'));
    expect(gitFilesProbe({ repo: dir, startMs: 0, endMs: Date.now(), committed: true })).toEqual([]);
  });
});
