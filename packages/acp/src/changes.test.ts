import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  BIG_DIFF_LINES,
  captureStart,
  checkCommitMessage,
  checkConventional,
  commitFiles,
  commitsSince,
  dirtyPaths,
  fileDiff,
  findCommitlint,
  listChanges,
  newFileDiff,
  parseNameStatus,
  parseNumstat,
  parsePorcelain,
  revertFile,
  suggestSubject,
} from './changes.js';

let repo = '';
let base = '';

/** process.env without the git identity and config vars of the calling shell, so only the repo's own config counts. */
const gitEnv = (): NodeJS.ProcessEnv =>
  Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_(AUTHOR_|COMMITTER_|CONFIG_COUNT$|CONFIG_KEY_|CONFIG_VALUE_)/.test(key)));

const git = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8', env: gitEnv() }).trim();
const put = (file: string, text: string | Buffer): void => {
  mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
  writeFileSync(path.join(repo, file), text);
};
const read = (file: string): string => readFileSync(path.join(repo, file), 'utf8');

beforeEach(() => {
  repo = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'acc-changes-')));
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.name', 't');
  git(repo, 'config', 'user.email', 't@t');
  git(repo, 'config', 'core.autocrlf', 'false');
  put('a.txt', 'one\ntwo\nthree\n');
  put('b.txt', 'bee\n');
  put('src/c.ts', 'export const c = 1;\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'chore: Init');
  base = git(repo, 'rev-parse', 'HEAD');
});

describe('parsers', () => {
  it('reads name-status with renames and copies', () => {
    expect(parseNameStatus('M\0a.txt\0A\0new.txt\0D\0gone.txt\0R087\0old.txt\0renamed.txt\0C100\0from.txt\0copy.txt\0')).toEqual([
      { status: 'M', path: 'a.txt' },
      { status: 'A', path: 'new.txt' },
      { status: 'D', path: 'gone.txt' },
      { status: 'R', path: 'renamed.txt', oldPath: 'old.txt' },
      { status: 'A', path: 'copy.txt' },
    ]);
  });

  it('reads numstat, binary files and renames, with backslashes turned into slashes', () => {
    const map = parseNumstat('3\t1\ta.txt\0-\t-\timg.png\x002\t0\t\0old.txt\0dir\\new.txt\0');
    expect(map.get('a.txt')).toEqual({ added: 3, removed: 1, binary: false });
    expect(map.get('img.png')).toEqual({ added: null, removed: null, binary: true });
    expect(map.get('dir/new.txt')).toEqual({ added: 2, removed: 0, binary: false });
  });

  it('reads porcelain status, a rename lists both names', () => {
    expect(parsePorcelain(' M a.txt\0?? n.txt\0R  new.txt\0old.txt\0')).toEqual(['a.txt', 'n.txt', 'new.txt', 'old.txt']);
  });
});

describe('listChanges', () => {
  it('lists modified, deleted, renamed and untracked files with the counts of git diff --numstat', async () => {
    put('a.txt', 'one\nTWO\nthree\nfour\n');
    rmSync(path.join(repo, 'b.txt'));
    renameSync(path.join(repo, 'src/c.ts'), path.join(repo, 'src/d.ts'));
    put('new.txt', 'x\ny\n');
    git(repo, 'add', '-A', 'src');
    const { files } = await listChanges({ cwd: repo, base });
    expect(files.map((f) => [f.path, f.status, f.added, f.removed, f.untracked])).toEqual([
      ['a.txt', 'M', 2, 1, false],
      ['b.txt', 'D', 0, 1, false],
      ['new.txt', 'A', 2, 0, true],
      ['src/d.ts', 'R', 0, 0, false],
    ]);
    expect(files.find((f) => f.path === 'src/d.ts')?.oldPath).toBe('src/c.ts');
    // The numbers git itself prints for the tracked files.
    const numstat = git(repo, 'diff', '--numstat', base).split('\n');
    expect(numstat).toContain('2\t1\ta.txt');
    expect(numstat).toContain('0\t1\tb.txt');
  });

  it('includes commits made since the base and sees a clean tree as no changes', async () => {
    expect((await listChanges({ cwd: repo, base })).files).toEqual([]);
    put('a.txt', 'changed\n');
    git(repo, 'commit', '-q', '-am', 'fix: Change a');
    put('b.txt', 'bee two\n');
    const { files } = await listChanges({ cwd: repo, base });
    expect(files.map((f) => [f.path, f.status])).toEqual([
      ['a.txt', 'M'],
      ['b.txt', 'M'],
    ]);
  });

  it('works from a sub folder of the repository and returns paths from the root', async () => {
    put('src/c.ts', 'export const c = 2;\n');
    const { files, root } = await listChanges({ cwd: path.join(repo, 'src'), base });
    expect(root).toBe(repo);
    expect(files.map((f) => f.path)).toEqual(['src/c.ts']);
  });

  it('marks a binary untracked file and does not count its lines', async () => {
    put('img.bin', Buffer.from([0, 1, 2, 0, 3]));
    const file = (await listChanges({ cwd: repo, base })).files[0]!;
    expect(file).toMatchObject({ path: 'img.bin', binary: true, added: null, untracked: true });
  });
});

describe('fileDiff', () => {
  it('returns the unified diff of a tracked file', async () => {
    put('a.txt', 'one\nTWO\nthree\n');
    const diff = await fileDiff({ cwd: repo, base, path: 'a.txt' });
    expect(diff.kind).toBe('diff');
    expect(diff.kind === 'diff' && diff.text).toContain('-two\n+TWO\n');
  });

  it('builds the diff of an untracked file, with and without a final newline', async () => {
    put('n.txt', 'x\ny');
    const diff = await fileDiff({ cwd: repo, base, path: 'n.txt' });
    expect(diff.kind === 'diff' && diff.text).toBe(
      'diff --git a/n.txt b/n.txt\nnew file mode 100644\n--- /dev/null\n+++ b/n.txt\n@@ -0,0 +1,2 @@\n+x\n+y\n\\ No newline at end of file\n'
    );
    expect(newFileDiff('e.txt', '')).toContain('+++ b/e.txt');
    expect(newFileDiff('c.txt', 'a\r\nb\r\n')).toContain('+a\n+b\n');
  });

  it('shows a summary for a binary file and for a very large one until forced', async () => {
    put('img.bin', Buffer.from([0, 1, 2]));
    expect(await fileDiff({ cwd: repo, base, path: 'img.bin' })).toEqual({ kind: 'binary' });
    put('big.txt', `${'line\n'.repeat(BIG_DIFF_LINES + 5)}`);
    expect(await fileDiff({ cwd: repo, base, path: 'big.txt' })).toEqual({ kind: 'large', lines: BIG_DIFF_LINES + 5 });
    const forced = await fileDiff({ cwd: repo, base, path: 'big.txt', force: true });
    expect(forced.kind === 'diff' && forced.text.split('\n').length).toBeGreaterThan(BIG_DIFF_LINES);
  });

  it('keeps the text of a secrets file back until it is asked for', async () => {
    put('.env.local', 'TOKEN=abc\n');
    git(repo, 'add', '-f', '.env.local');
    expect(await fileDiff({ cwd: repo, base, path: '.env.local' })).toEqual({ kind: 'sensitive' });
    const forced = await fileDiff({ cwd: repo, base, path: '.env.local', force: true });
    expect(forced.kind === 'diff' && forced.text).toContain('+TOKEN=abc');
  });

  it('refuses a path that has no changes, and one that leaves the repository', async () => {
    put('a.txt', 'z\n');
    await expect(fileDiff({ cwd: repo, base, path: 'b.txt' })).rejects.toThrow('has no changes');
    await expect(fileDiff({ cwd: repo, base, path: '../outside.txt' })).rejects.toThrow();
    await expect(fileDiff({ cwd: repo, base, path: '--output=/tmp/x' })).rejects.toThrow('has no changes');
  });
});

describe('revertFile', () => {
  it('restores a modified file and a deleted one, and leaves the others alone', async () => {
    put('a.txt', 'edited\n');
    put('b.txt', 'edited too\n');
    await revertFile({ cwd: repo, base, path: 'a.txt' });
    expect(read('a.txt')).toBe('one\ntwo\nthree\n');
    expect(read('b.txt')).toBe('edited too\n');
    rmSync(path.join(repo, 'b.txt'));
    await revertFile({ cwd: repo, base, path: 'b.txt' });
    expect(read('b.txt')).toBe('bee\n');
    expect((await listChanges({ cwd: repo, base })).files).toEqual([]);
  });

  it('removes an untracked file and a staged new file, since the base did not have them', async () => {
    put('n.txt', 'x\n');
    put('dir/s.txt', 's\n');
    git(repo, 'add', 'dir/s.txt');
    expect(await revertFile({ cwd: repo, base, path: 'n.txt' })).toEqual({ path: 'n.txt', action: 'removed' });
    await revertFile({ cwd: repo, base, path: 'dir/s.txt' });
    expect(existsSync(path.join(repo, 'n.txt'))).toBe(false);
    expect(existsSync(path.join(repo, 'dir/s.txt'))).toBe(false);
    expect((await listChanges({ cwd: repo, base })).files).toEqual([]);
  });

  it('undoes a rename: the new name goes, the old one comes back', async () => {
    git(repo, 'mv', 'src/c.ts', 'src/d.ts');
    await revertFile({ cwd: repo, base, path: 'src/d.ts' });
    expect(existsSync(path.join(repo, 'src/d.ts'))).toBe(false);
    expect(read('src/c.ts')).toBe('export const c = 1;\n');
  });

  it('puts back the base version of a file that was committed after the base', async () => {
    put('a.txt', 'committed\n');
    git(repo, 'commit', '-q', '-am', 'fix: Edit a');
    await revertFile({ cwd: repo, base, path: 'a.txt' });
    expect(read('a.txt')).toBe('one\ntwo\nthree\n');
  });
});

describe('checkConventional', () => {
  it.each([
    ['feat: Add changes panel', true],
    ['fix(web): Handle empty list', true],
    ['feat: add changes panel', false],
    ['feature: Add changes panel', false],
    ['Add changes panel', false],
    ['feat: Add changes panel.', false],
    ['feat:  ', false],
    [`feat: ${'A'.repeat(100)}`, false],
    ['feat: Add panel\nbody without blank line', false],
    ['feat: Add panel\n\nA body line.', true],
  ])('%j -> %s', (message, ok) => {
    expect(checkConventional(message).ok).toBe(ok);
  });
});

describe('findCommitlint and checkCommitMessage', () => {
  it('finds nothing in a repo without a config, and uses the built-in check', async () => {
    expect(findCommitlint(repo)).toBeNull();
    expect(await checkCommitMessage({ cwd: repo, message: 'feat: Fine' })).toEqual({ ok: true, errors: [], source: 'built-in' });
    expect((await checkCommitMessage({ cwd: repo, message: 'nope' })).ok).toBe(false);
    expect((await checkCommitMessage({ cwd: repo, message: '   ' })).errors).toEqual(['The commit message is empty']);
  });

  it('needs both a config and an installed CLI before it picks the repo commitlint', () => {
    put('commitlint.config.cjs', 'module.exports = {};');
    expect(findCommitlint(repo)).toBeNull();
    put('node_modules/@commitlint/cli/package.json', JSON.stringify({ bin: { commitlint: './cli.js' } }));
    expect(findCommitlint(repo)).toBeNull();
    put('node_modules/@commitlint/cli/cli.js', '');
    expect(findCommitlint(repo)).toBe(path.join(repo, 'node_modules/@commitlint/cli/cli.js'));
  });

  it('runs the real commitlint of the ACC repo when it is installed here', async () => {
    const accRoot = path.resolve(__dirname, '../../..');
    const script = findCommitlint(accRoot);
    if (!script) return;
    const bad = await checkCommitMessage({ cwd: accRoot, message: 'feat: lower case subject' });
    expect(bad).toMatchObject({ ok: false, source: 'commitlint' });
    expect(bad.errors.join('\n')).toMatch(/subject/i);
    expect(await checkCommitMessage({ cwd: accRoot, message: 'feat: Upper case subject' })).toMatchObject({ ok: true, source: 'commitlint' });
  }, 60_000);
});

describe('commitFiles', () => {
  it('commits only the selected files and leaves the rest as changes', async () => {
    put('a.txt', 'a2\n');
    put('b.txt', 'b2\n');
    put('n.txt', 'new\n');
    const result = await commitFiles({ cwd: repo, paths: ['a.txt', 'n.txt'], message: 'feat: Edit a and add n' });
    expect(result.subject).toBe('feat: Edit a and add n');
    expect(git(repo, 'show', '--name-only', '--format=', 'HEAD').split('\n').sort()).toEqual(['a.txt', 'n.txt']);
    const left = await listChanges({ cwd: repo, base: 'HEAD' });
    expect(left.files.map((f) => f.path)).toEqual(['b.txt']);
  });

  it('does not commit when the subject is bad, and says why', async () => {
    put('a.txt', 'a2\n');
    const before = git(repo, 'rev-parse', 'HEAD');
    await expect(commitFiles({ cwd: repo, paths: ['a.txt'], message: 'feat: lower case' })).rejects.toThrow(/capital letter/);
    expect(git(repo, 'rev-parse', 'HEAD')).toBe(before);
    expect(git(repo, 'status', '--porcelain')).toBe('M a.txt');
  });

  it('commits a deletion and a rename with both names, and ignores a path that is not changed', async () => {
    rmSync(path.join(repo, 'b.txt'));
    git(repo, 'mv', 'src/c.ts', 'src/d.ts');
    await commitFiles({ cwd: repo, paths: ['b.txt', 'src/d.ts', 'a.txt'], message: 'refactor: Move c and drop b' });
    expect(git(repo, 'status', '--porcelain')).toBe('');
    await expect(commitFiles({ cwd: repo, paths: ['a.txt'], message: 'fix: Nothing' })).rejects.toThrow('None of the selected files has uncommitted changes');
  });

  it('keeps unrelated staged work out of the commit', async () => {
    put('a.txt', 'a2\n');
    put('b.txt', 'b2\n');
    git(repo, 'add', 'b.txt');
    await commitFiles({ cwd: repo, paths: ['a.txt'], message: 'fix: Change a' });
    expect(git(repo, 'show', '--name-only', '--format=', 'HEAD')).toBe('a.txt');
    expect(git(repo, 'status', '--porcelain')).toBe('M  b.txt');
  });
});

describe('suggestSubject', () => {
  const f = (p: string, status: 'A' | 'M' | 'D' | 'R' = 'M') => ({ path: p, status });
  it('picks the type from where the files live and words the subject in Sentence case', () => {
    expect(suggestSubject([])).toBe('');
    expect(suggestSubject([f('src/agentsView.tsx')])).toBe('feat: Update agents view');
    expect(suggestSubject([f('docs/features/changes.md', 'A')])).toBe('docs: Add changes');
    expect(suggestSubject([f('src/a.test.ts'), f('src/b.test.ts')])).toBe('test: Update 2 files in src');
    expect(suggestSubject([f('package.json'), f('pnpm-lock.yaml')])).toBe('chore: Update 2 files');
    expect(suggestSubject([f('.github/workflows/ci.yml')])).toBe('ci: Update ci');
    expect(suggestSubject([f('src/old.ts', 'D')])).toBe('feat: Remove old');
    expect(suggestSubject([f('a/x.ts'), f('b/y.ts', 'A')])).toBe('feat: Update 2 files');
  });

  it('always passes the built-in check', () => {
    for (const files of [[f('x.ts')], [f('docs/a.md')], [f('src/a.test.ts', 'A')], [f('a/b.ts'), f('c/d.ts')]])
      expect(checkConventional(suggestSubject(files)).ok).toBe(true);
  });
});

describe('history and start record', () => {
  it('lists the commits since the base, newest first', async () => {
    put('a.txt', 'x\n');
    git(repo, 'commit', '-q', '-am', 'fix: First');
    put('a.txt', 'y\n');
    git(repo, 'commit', '-q', '-am', 'fix: Second');
    const list = await commitsSince({ cwd: repo, base });
    expect(list.map((c) => c.subject)).toEqual(['fix: Second', 'fix: First']);
    expect(list[0]).toMatchObject({ author: 't', sha: git(repo, 'rev-parse', 'HEAD') });
    expect(await commitsSince({ cwd: repo, base: 'HEAD' })).toEqual([]);
    expect(await commitsSince({ cwd: repo, base: 'no-such-ref' })).toEqual([]);
  });

  it('records HEAD and the files that were already changed when a session starts', async () => {
    put('a.txt', 'dirty\n');
    put('u.txt', 'untracked\n');
    expect(await dirtyPaths(repo)).toEqual(['a.txt', 'u.txt']);
    expect(await captureStart(repo)).toEqual({ sha: base, dirty: ['a.txt', 'u.txt'] });
  });

  it('returns null outside a git repository', async () => {
    const plain = mkdtempSync(path.join(tmpdir(), 'acc-nogit-'));
    expect(await captureStart(plain)).toBeNull();
  });
});
