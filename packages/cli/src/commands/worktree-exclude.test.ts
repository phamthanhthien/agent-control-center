import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { resolveGitExcludePath } from '@acc/core';
import { initAcc, syncRepo } from './engine.js';
import { installHooks } from '../hooks/hooks.js';

/** process.env without the git identity and config vars of the calling shell. */
const gitEnv = (): NodeJS.ProcessEnv =>
  Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_(AUTHOR_|COMMITTER_|CONFIG_COUNT$|CONFIG_KEY_|CONFIG_VALUE_)/.test(key)));

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: { ...gitEnv(), GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' },
  }).trim();

const previous = process.env.ACC_HOME;
const dirs: string[] = [];

afterEach(() => {
  if (previous === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = previous;
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('acc sync and hooks install inside a git worktree', () => {
  it('writes the shared info/exclude from a linked worktree (not under the .git file)', async () => {
    const home = mkdtempSync(path.join(tmpdir(), 'acc-home-'));
    const repo = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'acc-repo-')));
    dirs.push(home, repo);
    process.env.ACC_HOME = home;
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'config', 'user.name', 't');
    git(repo, 'config', 'user.email', 't@t');
    writeFileSync(path.join(repo, 'README.md'), '# t\n');
    git(repo, 'add', 'README.md');
    git(repo, 'commit', '-q', '-m', 'init');
    mkdirSync(path.join(repo, '.worktrees'), { recursive: true });
    const wt = path.join(repo, '.worktrees', 'lane');
    git(repo, 'worktree', 'add', '-q', '-b', 'lane', wt);

    expect(readFileSync(path.join(wt, '.git'), 'utf8')).toMatch(/^gitdir:/);
    expect(resolveGitExcludePath(wt)).toBe(path.join(repo, '.git', 'info', 'exclude'));

    initAcc(process.cwd());
    await syncRepo(wt, { accRoot: process.cwd() });
    const exclude = readFileSync(path.join(repo, '.git', 'info', 'exclude'), 'utf8');
    expect(exclude).toContain('# >>> agent-control-center');
    expect(exclude).toContain('.acc/');

    installHooks({ workspaces: [{ id: path.basename(wt), path: wt, delivery: 'local' }], home, node: 'node' });
    expect(readFileSync(path.join(repo, '.git', 'info', 'exclude'), 'utf8')).toContain('.cursor/hooks.json');
  });
});
