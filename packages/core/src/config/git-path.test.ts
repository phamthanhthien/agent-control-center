import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { resolveGitExcludePath } from './git-path.js';

/** process.env without the git identity and config vars of the calling shell. */
const gitEnv = (): NodeJS.ProcessEnv =>
  Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_(AUTHOR_|COMMITTER_|CONFIG_COUNT$|CONFIG_KEY_|CONFIG_VALUE_)/.test(key)));

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: { ...gitEnv(), GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' },
  }).trim();

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('resolveGitExcludePath', () => {
  it('points at .git/info/exclude in a normal repository', () => {
    const repo = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'acc-exclude-')));
    dirs.push(repo);
    git(repo, 'init', '-q', '-b', 'main');
    expect(resolveGitExcludePath(repo)).toBe(path.join(repo, '.git', 'info', 'exclude'));
  });

  it('resolves the common exclude file inside a real linked worktree', () => {
    const repo = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'acc-exclude-main-')));
    dirs.push(repo);
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'config', 'user.name', 't');
    git(repo, 'config', 'user.email', 't@t');
    writeFileSync(path.join(repo, 'a.txt'), 'a\n');
    git(repo, 'add', 'a.txt');
    git(repo, 'commit', '-q', '-m', 'init');
    mkdirSync(path.join(repo, '.worktrees'), { recursive: true });
    const wt = path.join(repo, '.worktrees', 'slot');
    git(repo, 'worktree', 'add', '-q', '-b', 'feat', wt);

    const exclude = resolveGitExcludePath(wt);
    expect(exclude).toBe(path.join(repo, '.git', 'info', 'exclude'));
    // Writing through the worktree path must hit the shared file, not invent repo/.git/info under the gitdir file.
    mkdirSync(path.dirname(exclude!), { recursive: true });
    writeFileSync(exclude!, '# from worktree\n');
    expect(readFileSync(path.join(repo, '.git', 'info', 'exclude'), 'utf8')).toContain('# from worktree');
    expect(resolveGitExcludePath(path.join(tmpdir(), 'no-repo-here'))).toBeNull();
  });
});
