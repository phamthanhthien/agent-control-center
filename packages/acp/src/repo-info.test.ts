import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { listBranches, listRepoFiles, listWorktrees, parseBranchLine, repoInfo } from './repo-info.js';

let repo = '';
const git = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

beforeEach(() => {
  repo = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'acc-repo-info-')));
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.name', 't');
  git(repo, 'config', 'user.email', 't@t');
  git(repo, 'config', 'core.autocrlf', 'false');
  writeFileSync(path.join(repo, 'a.txt'), 'one\n');
  git(repo, 'add', 'a.txt');
  git(repo, 'commit', '-q', '-m', 'init');
});

describe('parseBranchLine edge cases', () => {
  it('parses plain, upstream and detail forms', () => {
    expect(parseBranchLine('## main')).toEqual({ branch: 'main', upstream: null, ahead: null, behind: null });
    expect(parseBranchLine('## main...origin/main')).toEqual({ branch: 'main', upstream: 'origin/main', ahead: 0, behind: 0 });
    expect(parseBranchLine('## main...origin/main [behind 3]')).toEqual({ branch: 'main', upstream: 'origin/main', ahead: 0, behind: 3 });
    expect(parseBranchLine('## feat/x [gone]')).toEqual({ branch: 'feat/x', upstream: null, ahead: null, behind: null });
  });

  it('finishes fast on long adversarial lines', () => {
    const started = performance.now();
    parseBranchLine(`## ${'.'.repeat(100_000)}`);
    parseBranchLine(`## ${' ['.repeat(50_000)}`);
    parseBranchLine(`## a...${'b'.repeat(100_000)} [${'x'.repeat(100_000)}`);
    expect(performance.now() - started).toBeLessThan(500);
  });
});

describe('parseBranchLine', () => {
  it('reads the branch, the upstream and how far apart they are', () => {
    expect(parseBranchLine('## main...origin/main [ahead 2, behind 1]')).toEqual({ branch: 'main', upstream: 'origin/main', ahead: 2, behind: 1 });
    expect(parseBranchLine('## main...origin/main')).toEqual({ branch: 'main', upstream: 'origin/main', ahead: 0, behind: 0 });
    expect(parseBranchLine('## feat/x')).toEqual({ branch: 'feat/x', upstream: null, ahead: null, behind: null });
    expect(parseBranchLine('## HEAD (no branch)').branch).toBeNull();
    expect(parseBranchLine('## No commits yet on main').branch).toBe('main');
  });
});

describe('repoInfo', () => {
  it('reports the branch and counts changed and untracked files', async () => {
    expect(await repoInfo(repo)).toMatchObject({ isRepo: true, branch: 'main', dirty: 0, upstream: null });
    writeFileSync(path.join(repo, 'a.txt'), 'two\n');
    writeFileSync(path.join(repo, 'b.txt'), 'new\n');
    expect((await repoInfo(repo)).dirty).toBe(2);
  });

  it('counts commits ahead of the upstream', async () => {
    const remote = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'acc-repo-remote-')));
    git(remote, 'init', '-q', '--bare');
    git(repo, 'remote', 'add', 'origin', remote);
    git(repo, 'push', '-q', '-u', 'origin', 'main');
    writeFileSync(path.join(repo, 'c.txt'), 'c\n');
    git(repo, 'add', 'c.txt');
    git(repo, 'commit', '-q', '-m', 'more');
    expect(await repoInfo(repo)).toMatchObject({ upstream: 'origin/main', ahead: 1, behind: 0 });
  });

  it('says it is not a repository outside one', async () => {
    expect((await repoInfo(realpathSync.native(mkdtempSync(path.join(tmpdir(), 'acc-no-repo-'))))).isRepo).toBe(false);
  });
});

describe('listWorktrees and listBranches', () => {
  it('lists the main checkout first, then linked worktrees with their branch', async () => {
    const other = path.join(repo, '.worktrees', 'other');
    git(repo, 'worktree', 'add', '-q', '-b', 'feat/other', other);
    const found = await listWorktrees(repo);
    expect(found.map((w) => [path.basename(w.path), w.branch, w.main])).toEqual([
      [path.basename(repo), 'main', true],
      ['other', 'feat/other', false],
    ]);
    expect(await listBranches(repo)).toEqual(['main', 'feat/other']);
  });
});

describe('listRepoFiles', () => {
  it('lists tracked and new files and skips ignored ones', async () => {
    writeFileSync(path.join(repo, '.gitignore'), 'out/\n');
    mkdirSync(path.join(repo, 'out'));
    writeFileSync(path.join(repo, 'out', 'x.js'), '1');
    writeFileSync(path.join(repo, 'new.txt'), '1');
    expect((await listRepoFiles(repo)).sort()).toEqual(['.gitignore', 'a.txt', 'new.txt']);
    expect(await listRepoFiles(path.join(repo, 'nowhere'))).toEqual([]);
  });
});
