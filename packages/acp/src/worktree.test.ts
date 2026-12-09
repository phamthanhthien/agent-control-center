import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  WorktreeError,
  isInsideDir,
  listAccWorktrees,
  pathKey,
  lines,
  copyIntoWorktree,
  createWorktree,
  mergeWorktree,
  readWorktreeConfig,
  removeWorktree,
  runSetup,
  worktreePath,
  worktreeStatus,
} from './worktree.js';

let repo = '';

/** process.env without the git identity and config vars of the calling shell, so only the repo's own config counts. */
const gitEnv = (): NodeJS.ProcessEnv =>
  Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_(AUTHOR_|COMMITTER_|CONFIG_COUNT$|CONFIG_KEY_|CONFIG_VALUE_)/.test(key)));

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: { ...gitEnv(), GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' },
  }).trim();

const commit = (cwd: string, file: string, text: string, message = 'change'): void => {
  mkdirSync(path.dirname(path.join(cwd, file)), { recursive: true });
  writeFileSync(path.join(cwd, file), text);
  git(cwd, 'add', file);
  git(cwd, 'commit', '-q', '-m', message);
};

beforeEach(() => {
  repo = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'acc-wt-')));
  git(repo, 'init', '-q', '-b', 'main');
  // A local identity and no EOL conversion: a CI machine has no global config and Windows git defaults to autocrlf.
  git(repo, 'config', 'user.name', 't');
  git(repo, 'config', 'user.email', 't@t');
  git(repo, 'config', 'core.autocrlf', 'false');
  commit(repo, 'a.txt', 'one\n', 'init');
});

describe('names', () => {
  it('puts the worktree under .worktrees/acc-<shortid>', () => {
    expect(worktreePath('/r', '01HXYZ-ABCDEFG')).toBe(path.join('/r', '.worktrees', 'acc-01hxyzab'));
  });
});

describe('createWorktree', () => {
  it('adds a worktree on a new branch from HEAD and records the base commit', async () => {
    const made = await createWorktree({ repo, sessionKey: 'k1k1k1k1', branch: 'acc/one-abcd' });
    expect(made.path).toBe(path.join(repo, '.worktrees', 'acc-k1k1k1k1'));
    expect(made).toMatchObject({ branch: 'acc/one-abcd', baseRef: 'main', baseSha: git(repo, 'rev-parse', 'HEAD') });
    expect(git(made.path, 'branch', '--show-current')).toBe('acc/one-abcd');
    // The worktree folder never shows up in the main checkout's status.
    expect(git(repo, 'status', '--porcelain')).toBe('');
  });

  it('branches from another base when asked', async () => {
    commit(repo, 'a.txt', 'two\n');
    const first = git(repo, 'rev-parse', 'HEAD~1');
    const made = await createWorktree({ repo, sessionKey: 'k2k2k2k2', branch: 'acc/old-abcd', base: first });
    expect(made.baseSha).toBe(first);
    expect(readFileSync(path.join(made.path, 'a.txt'), 'utf8')).toBe('one\n');
  });

  it('refuses a bad name, a taken name and an unknown base', async () => {
    await expect(createWorktree({ repo, sessionKey: 'k3', branch: 'bad name' })).rejects.toThrow(/not a valid branch/);
    await expect(createWorktree({ repo, sessionKey: 'k3', branch: '-x' })).rejects.toThrow(/not a valid branch/);
    await expect(createWorktree({ repo, sessionKey: 'k3', branch: 'main' })).rejects.toThrow(/already exists/);
    await expect(createWorktree({ repo, sessionKey: 'k3', branch: 'acc/x-1111', base: 'nope' })).rejects.toThrow(/does not exist/);
    expect(existsSync(path.join(repo, '.worktrees', 'acc-k3'))).toBe(false);
  });

  it('lets two sessions edit the same file name without a conflict', async () => {
    const a = await createWorktree({ repo, sessionKey: 'aaaaaaaa', branch: 'acc/a-1111' });
    const b = await createWorktree({ repo, sessionKey: 'bbbbbbbb', branch: 'acc/b-2222' });
    writeFileSync(path.join(a.path, 'new.txt'), 'from a\n');
    writeFileSync(path.join(b.path, 'new.txt'), 'from b\n');
    expect(readFileSync(path.join(a.path, 'new.txt'), 'utf8')).toBe('from a\n');
    expect(readFileSync(path.join(b.path, 'new.txt'), 'utf8')).toBe('from b\n');
    expect(existsSync(path.join(repo, 'new.txt'))).toBe(false);
  });
});

describe('worktreeStatus', () => {
  it('reports dirty files, ahead and behind', async () => {
    const made = await createWorktree({ repo, sessionKey: 'st000000', branch: 'acc/st-1111' });
    expect(await worktreeStatus({ path: made.path, base: 'main' })).toMatchObject({ exists: true, dirty: false, ahead: 0, behind: 0 });
    writeFileSync(path.join(made.path, 'x.txt'), 'x');
    commit(made.path, 'y.txt', 'y');
    commit(repo, 'z.txt', 'z');
    const status = await worktreeStatus({ path: made.path, base: 'main' });
    expect(status).toMatchObject({ exists: true, dirty: true, ahead: 1, behind: 1 });
    expect(status.changed).toEqual(['x.txt']);
    expect(await worktreeStatus({ path: path.join(repo, 'gone'), base: 'main' })).toMatchObject({ exists: false, dirty: false });
  });
});

describe('mergeWorktree', () => {
  it('fast-forwards when the base did not move', async () => {
    const made = await createWorktree({ repo, sessionKey: 'ff000000', branch: 'acc/ff-1111' });
    commit(made.path, 'b.txt', 'b');
    const result = await mergeWorktree({ repo, branch: made.branch, base: 'main', worktree: made.path });
    expect(result.kind).toBe('fast-forward');
    expect(readFileSync(path.join(repo, 'b.txt'), 'utf8')).toBe('b');
  });

  it('makes a merge commit when both sides moved', async () => {
    const made = await createWorktree({ repo, sessionKey: 'mc000000', branch: 'acc/mc-1111' });
    commit(made.path, 'b.txt', 'b');
    commit(repo, 'c.txt', 'c');
    const result = await mergeWorktree({ repo, branch: made.branch, base: 'main', worktree: made.path });
    expect(result.kind).toBe('merge');
    expect(existsSync(path.join(repo, 'b.txt')) && existsSync(path.join(repo, 'c.txt'))).toBe(true);
  });

  it('says up-to-date when there is nothing to merge', async () => {
    const made = await createWorktree({ repo, sessionKey: 'ut000000', branch: 'acc/ut-1111' });
    expect((await mergeWorktree({ repo, branch: made.branch, base: 'main' })).kind).toBe('up-to-date');
  });

  it('merges with a throwaway identity when git has none', async () => {
    const made = await createWorktree({ repo, sessionKey: 'id000000', branch: 'acc/id-1111' });
    commit(made.path, 'b.txt', 'b');
    commit(repo, 'c.txt', 'c');
    git(repo, 'config', '--unset', 'user.name');
    git(repo, 'config', '--unset', 'user.email');
    const empty = path.join(repo, '..', `${path.basename(repo)}-gitconfig`);
    writeFileSync(empty, '');
    const saved = { ...process.env };
    // useConfigOnly stops git from guessing an identity from the host, so the merge has none.
    Object.assign(process.env, {
      GIT_CONFIG_GLOBAL: empty,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: 'user.useConfigOnly',
      GIT_CONFIG_VALUE_0: 'true',
    });
    for (const key of ['GIT_AUTHOR_NAME', 'GIT_AUTHOR_EMAIL', 'GIT_COMMITTER_NAME', 'GIT_COMMITTER_EMAIL', 'EMAIL']) delete process.env[key];
    try {
      expect((await mergeWorktree({ repo, branch: made.branch, base: 'main', worktree: made.path })).kind).toBe('merge');
    } finally {
      process.env = saved;
      rmSync(empty, { force: true });
    }
  });

  it('stops on a conflict, lists the files and leaves the checkout as it was', async () => {
    const made = await createWorktree({ repo, sessionKey: 'cf000000', branch: 'acc/cf-1111' });
    commit(made.path, 'a.txt', 'worktree\n');
    commit(repo, 'a.txt', 'main\n');
    const before = git(repo, 'rev-parse', 'HEAD');
    const error = await mergeWorktree({ repo, branch: made.branch, base: 'main', worktree: made.path }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(WorktreeError);
    expect((error as WorktreeError).conflicts).toEqual(['a.txt']);
    expect(git(repo, 'rev-parse', 'HEAD')).toBe(before);
    expect(git(repo, 'status', '--porcelain')).toBe('');
    expect(readFileSync(path.join(repo, 'a.txt'), 'utf8')).toBe('main\n');
  });

  it('refuses a dirty worktree, a dirty checkout and the wrong branch', async () => {
    const made = await createWorktree({ repo, sessionKey: 'rf000000', branch: 'acc/rf-1111' });
    writeFileSync(path.join(made.path, 'u.txt'), 'u');
    await expect(mergeWorktree({ repo, branch: made.branch, base: 'main', worktree: made.path })).rejects.toThrow(/worktree has uncommitted/);
    await expect(mergeWorktree({ repo, branch: made.branch, base: 'develop' })).rejects.toThrow(/not on develop/);
    writeFileSync(path.join(repo, 'a.txt'), 'dirty\n');
    await expect(mergeWorktree({ repo, branch: made.branch, base: 'main' })).rejects.toThrow(/main checkout has uncommitted/);
  });
});

describe('removeWorktree', () => {
  it('refuses a dirty worktree unless forced, and keeps the branch unless asked', async () => {
    const made = await createWorktree({ repo, sessionKey: 'rm000000', branch: 'acc/rm-1111' });
    writeFileSync(path.join(made.path, 'dirty.txt'), 'x');
    await expect(removeWorktree({ repo, path: made.path, branch: made.branch })).rejects.toThrow(/uncommitted change/);
    expect(existsSync(made.path)).toBe(true);
    await removeWorktree({ repo, path: made.path, branch: made.branch, force: true });
    expect(existsSync(made.path)).toBe(false);
    expect(git(repo, 'branch', '--list', made.branch)).toContain(made.branch);
  });

  it('removes a clean worktree and its branch when asked, and survives a folder that is already gone', async () => {
    const made = await createWorktree({ repo, sessionKey: 'rc000000', branch: 'acc/rc-1111' });
    await removeWorktree({ repo, path: made.path, branch: made.branch, deleteBranch: true });
    expect(existsSync(made.path)).toBe(false);
    expect(git(repo, 'branch', '--list', made.branch)).toBe('');
    await expect(removeWorktree({ repo, path: made.path, branch: made.branch, deleteBranch: true })).resolves.toBeUndefined();
  });
});

describe('.acc/worktree.json', () => {
  it('reads copy and setup, and copies only files inside the repo', async () => {
    mkdirSync(path.join(repo, '.acc'), { recursive: true });
    writeFileSync(path.join(repo, '.acc', 'worktree.json'), JSON.stringify({ copy: ['.env.local', '../escape', 'missing.txt'], setup: ' echo hi ' }));
    writeFileSync(path.join(repo, '.env.local'), 'KEY=1\n');
    const config = readWorktreeConfig(repo);
    expect(config).toEqual({ copy: ['.env.local', '../escape', 'missing.txt'], setup: 'echo hi' });
    const made = await createWorktree({ repo, sessionKey: 'cp000000', branch: 'acc/cp-1111' });
    expect(copyIntoWorktree(repo, made.path, config.copy)).toEqual(['.env.local']);
    expect(readFileSync(path.join(made.path, '.env.local'), 'utf8')).toBe('KEY=1\n');
    expect(readWorktreeConfig(path.join(repo, 'nope'))).toEqual({ copy: [], setup: null });
  });

  it('runs the setup command in the worktree and streams its output', async () => {
    const made = await createWorktree({ repo, sessionKey: 'su000000', branch: 'acc/su-1111' });
    const out: string[] = [];
    expect(await runSetup('node -p "process.cwd()" && echo done', made.path, (t) => out.push(t))).toBe(0);
    expect(out.join('')).toContain(made.path);
    expect(out.join('')).toContain('done');
    expect(await runSetup('exit 3', made.path, () => undefined)).toBe(3);
  });
});

describe('Windows path handling', () => {
  it('builds the worktree folder with the platform separator', () => {
    expect(worktreePath('C:\\work\\repo', 'ab-CD_12345678', path.win32)).toBe('C:\\work\\repo\\.worktrees\\acc-abcd1234');
  });

  it('isInsideDir accepts children and refuses siblings and other drives (win32)', () => {
    const root = 'C:\\work\\repo';
    expect(isInsideDir(root, 'C:\\work\\repo', path.win32)).toBe(true);
    expect(isInsideDir(root, 'C:\\work\\repo\\.env.local', path.win32)).toBe(true);
    expect(isInsideDir(root, 'C:\\work\\repo-other\\x', path.win32)).toBe(false);
    expect(isInsideDir(root, 'C:\\work\\repo\\..\\x', path.win32)).toBe(false);
    expect(isInsideDir(root, 'D:\\work\\repo\\x', path.win32)).toBe(false);
  });

  it('isInsideDir works with posix paths', () => {
    expect(isInsideDir('/a/b', '/a/b/c', path.posix)).toBe(true);
    expect(isInsideDir('/a/b', '/a/bc', path.posix)).toBe(false);
  });

  it('lines splits on CRLF and LF', () => {
    expect(lines('a\r\nb\nc\r\n')).toEqual(['a', 'b', 'c']);
  });
});

describe('listAccWorktrees', () => {
  it('lists the acc-* worktrees of the repo and not the main checkout or foreign ones', async () => {
    const made = await createWorktree({ repo, sessionKey: 'orph1234', branch: 'acc/orphan' });
    git(repo, 'worktree', 'add', '-q', '-b', 'other', path.join(repo, '.worktrees', 'manual'));
    const listed = await listAccWorktrees(repo);
    expect(listed).toEqual([{ path: made.path, branch: 'acc/orphan' }]);
  });

  it('compares paths without case or trailing separators on Windows', () => {
    expect(pathKey('C:\\Work\\Repo\\', 'win32')).toBe(pathKey('c:\\work\\repo', 'win32'));
    expect(pathKey('/a/b/', 'linux')).toBe('/a/b');
    expect(pathKey('/a/B', 'linux')).not.toBe(pathKey('/a/b', 'linux'));
  });
});
