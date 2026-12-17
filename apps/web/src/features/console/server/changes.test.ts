import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { captureStart } from '@acc/acp';
import { AcpRecorder, closeDatabase, openDatabase } from '@acc/db';

const hostHeader = vi.hoisted(() => ({ value: '127.0.0.1:3456' as string | null }));
vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({ headers: async () => ({ get: (name: string) => (name === 'host' ? hostHeader.value : null) }) }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
const enabled = vi.hoisted(() => ({ value: ['kiro', 'cursor'] as string[] }));
vi.mock('@/lib/server/enabled-agents', () => ({ readEnabledAgents: () => enabled.value }));

import { commitChanges, revertChange, suggestCommit } from './changes-actions';
import { editorSchemeFor, readChanges, readFileDiffOf, readHistory } from './changes';

const saved = { home: process.env.ACC_HOME };
const NOW = Date.parse('2026-12-08T02:00:00.000Z');
let repo = '';
let home = '';

/** process.env without the git identity and config vars of the calling shell, so only the repo's own config counts. */
const gitEnv = (): NodeJS.ProcessEnv =>
  Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !/^GIT_(AUTHOR_|COMMITTER_|CONFIG_COUNT$|CONFIG_KEY_|CONFIG_VALUE_)/.test(key))
  ) as NodeJS.ProcessEnv;

const git = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8', env: gitEnv() }).trim();
/** Windows can hold the folder for a moment after the git child processes exit (EBUSY); try again briefly. */
async function moveFolder(from: string, to: string): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      renameSync(from, to);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (attempt >= 50 || (code !== 'EBUSY' && code !== 'EPERM')) throw error;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
}

const put = (file: string, text: string): void => {
  mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
  writeFileSync(path.join(repo, file), text);
};
const edit = (file: string, newText: string, oldText: string | null = null) => ({
  id: `call-${file}-${Math.random()}`,
  name: 'write',
  kind: 'edit',
  ok: true,
  diffs: [{ path: path.join(repo, file), oldText, newText }],
});

/** A session row as the host writes it, with the repo as its folder, and a recorder to add turns and edits. */
async function startSession(options: { dirty?: boolean; worktree?: boolean } = {}) {
  const start = (await captureStart(repo))!;
  const db = openDatabase(path.join(home, 'acc.db'));
  const recorder = AcpRecorder.start(db, home, {
    workspaceId: 'app',
    machineId: 'm1',
    target: 'kiro',
    nativeId: `native-${Math.random()}`,
    cwd: repo,
    start,
    ...(options.worktree ? { worktree: { path: repo, branch: 'main', baseRef: 'main', baseSha: start.sha! } } : {}),
    now: NOW,
  });
  return { db, recorder, id: recorder.id };
}

beforeEach(() => {
  hostHeader.value = '127.0.0.1:3456';
  enabled.value = ['kiro', 'cursor'];
  home = realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-changes-home-')));
  process.env.ACC_HOME = home;
  repo = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'acc-changes-repo-')));
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.name', 't');
  git(repo, 'config', 'user.email', 't@t');
  git(repo, 'config', 'core.autocrlf', 'false');
  put('a.txt', 'one\ntwo\n');
  put('notes.md', 'notes\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'chore: Seed');
});

afterEach(() => {
  if (saved.home === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = saved.home;
});

describe('Changes panel data', () => {
  it('lists three files edited over two turns with their turn chips and the counts of git diff --numstat', async () => {
    const { db, recorder, id } = await startSession();
    recorder.prompt('first turn', NOW + 1);
    put('a.txt', 'one\nTWO\nthree\n');
    recorder.tool(edit('a.txt', 'one\nTWO\nthree\n', 'one\ntwo\n'), NOW + 2);
    put('b.txt', 'bee\n');
    recorder.tool(edit('b.txt', 'bee\n'), NOW + 3);
    recorder.stop('end_turn', NOW + 4);
    recorder.prompt('second turn', NOW + 5);
    put('a.txt', 'one\nTWO\nthree\nfour\n');
    recorder.tool(edit('a.txt', 'one\nTWO\nthree\nfour\n', 'one\nTWO\nthree\n'), NOW + 6);
    put('src/c.ts', 'export {};\n');
    recorder.tool(edit('src/c.ts', 'export {};\n'), NOW + 7);
    recorder.stop('end_turn', NOW + 8);
    closeDatabase(db);

    const result = await readChanges(id);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data).toMatchObject({ baseKind: 'session-start', turns: 2, busy: false, root: repo, editor: 'kiro' });
    expect(result.data.files.map((f) => [f.path, f.status, f.added, f.removed, f.turns, f.unknownTurn, f.wasDirty])).toEqual([
      ['a.txt', 'M', 3, 1, [1, 2], false, false],
      ['b.txt', 'A', 1, 0, [1], false, false],
      ['src/c.ts', 'A', 1, 0, [2], false, false],
    ]);
    // The tracked file's numbers are what git prints.
    expect(git(repo, 'diff', '--numstat', 'HEAD')).toBe('3\t1\ta.txt');
  });

  it('marks a file that changed with no edit event as unknown, and a file that was dirty before the session', async () => {
    put('notes.md', 'my own notes change\n');
    const { db, recorder, id } = await startSession();
    recorder.prompt('go', NOW + 1);
    put('notes.md', 'my own notes change\nand the agent added a line\n');
    recorder.tool(edit('notes.md', 'x', 'y'), NOW + 2);
    put('made-by-shell.txt', 'x\n');
    recorder.stop('end_turn', NOW + 3);
    closeDatabase(db);

    const result = await readChanges(id);
    if (!result.ok) throw new Error(result.message);
    expect(result.data.files.map((f) => [f.path, f.turns, f.unknownTurn, f.wasDirty])).toEqual([
      ['made-by-shell.txt', [], true, false],
      ['notes.md', [1], false, true],
    ]);
  });

  it('finds the turns of a file when the session folder is reached through a symlink', async () => {
    const link = path.join(realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-changes-link-'))), 'repo-link');
    try {
      symlinkSync(repo, link, 'dir');
    } catch {
      return; // no symlink privilege (Windows without developer mode)
    }
    const start = (await captureStart(repo))!;
    const db = openDatabase(path.join(home, 'acc.db'));
    const recorder = AcpRecorder.start(db, home, { workspaceId: 'app', machineId: 'm1', target: 'kiro', nativeId: 'linked', cwd: link, start, now: NOW });
    recorder.prompt('go', NOW + 1);
    put('a.txt', 'one\nchanged\n');
    recorder.tool({ id: 'c1', name: 'write', kind: 'edit', ok: true, diffs: [{ path: path.join(link, 'a.txt'), oldText: null, newText: 'x' }] }, NOW + 2);
    recorder.stop('end_turn', NOW + 3);
    closeDatabase(db);
    const result = await readChanges(recorder.id);
    if (!result.ok) throw new Error(result.message);
    expect(result.data.files.map((f) => [f.path, f.turns])).toEqual([['a.txt', [1]]]);
  });

  it('diffs a worktree session against its base commit and a session with no record against HEAD, with a note', async () => {
    const worktree = await startSession({ worktree: true });
    expect((await readChanges(worktree.id)).ok && (await readChanges(worktree.id))).toMatchObject({ data: { baseKind: 'worktree' } });
    closeDatabase(worktree.db);

    // An old session: no start record at all.
    const db = openDatabase(path.join(home, 'acc.db'));
    const old = AcpRecorder.start(db, home, { workspaceId: 'app', machineId: 'm1', target: 'kiro', nativeId: 'old', cwd: repo, now: NOW });
    closeDatabase(db);
    const result = await readChanges(old.id);
    expect(result).toMatchObject({ ok: true, data: { baseKind: 'head', base: 'HEAD' } });
  });

  it('says why when the session or its folder is gone', async () => {
    expect(await readChanges('nope')).toEqual({ ok: false, message: 'This session has no recorded folder' });
    const { db, id } = await startSession();
    closeDatabase(db);
    // Next to the repo under its own name: a shared `moved` folder in the temp dir clashes with a parallel run.
    const folder = `${repo}-moved`;
    await moveFolder(repo, folder);
    expect(await readChanges(id)).toEqual({ ok: false, message: 'The session folder no longer exists' });
    await moveFolder(folder, repo);
  });

  it('chooses the editor link from the session agent, then from another switched-on agent, otherwise none', () => {
    expect(editorSchemeFor('kiro', ['kiro', 'cursor'])).toBe('kiro');
    expect(editorSchemeFor('cursor', ['kiro', 'cursor'])).toBe('cursor');
    expect(editorSchemeFor('claude-code', ['claude-code', 'cursor'])).toBe('cursor');
    expect(editorSchemeFor('kiro', ['cursor'])).toBe('cursor');
    expect(editorSchemeFor('codex', ['codex'])).toBeNull();
  });

  it('reads one file diff and the commits since the base', async () => {
    const { db, id } = await startSession();
    closeDatabase(db);
    put('a.txt', 'one\nTWO\n');
    git(repo, 'commit', '-q', '-am', 'fix: Change a');
    put('b.txt', 'bee\n');
    const diff = await readFileDiffOf(id, 'a.txt', false);
    expect(diff.ok && diff.diff.kind === 'diff' && diff.diff.text).toContain('+TWO');
    expect(await readFileDiffOf(id, 'seed.txt', false)).toMatchObject({ ok: false });
    const history = await readHistory(id);
    expect(history.ok && history.commits.map((c) => c.subject)).toEqual(['fix: Change a']);
  });
});

describe('Changes panel actions', () => {
  const session = async () => {
    const { db, recorder, id } = await startSession();
    recorder.prompt('turn one', NOW + 1);
    put('a.txt', 'one\nchanged\n');
    recorder.tool(edit('a.txt', 'one\nchanged\n', 'one\ntwo\n'), NOW + 2);
    put('b.txt', 'bee\n');
    recorder.tool(edit('b.txt', 'bee\n'), NOW + 3);
    recorder.stop('end_turn', NOW + 4);
    closeDatabase(db);
    return id;
  };

  it('reverts a file and the list updates', async () => {
    const id = await session();
    expect(await revertChange({ sessionId: id, path: 'a.txt' })).toEqual({ ok: true, message: 'Restored a.txt' });
    expect(readFileSync(path.join(repo, 'a.txt'), 'utf8')).toBe('one\ntwo\n');
    expect(await revertChange({ sessionId: id, path: 'b.txt' })).toEqual({ ok: true, message: 'Removed b.txt' });
    expect(existsSync(path.join(repo, 'b.txt'))).toBe(false);
    const after = await readChanges(id);
    expect(after.ok && after.data.files).toEqual([]);
  });

  it('refuses to revert a file that was already changed before the session, or one with no changes', async () => {
    put('notes.md', 'mine\n');
    const id = await session();
    expect(await revertChange({ sessionId: id, path: 'notes.md' })).toMatchObject({ ok: false, message: expect.stringContaining('already had changes') });
    expect(readFileSync(path.join(repo, 'notes.md'), 'utf8')).toBe('mine\n');
    expect(await revertChange({ sessionId: id, path: 'seed.txt' })).toMatchObject({ ok: false, message: 'seed.txt has no changes' });
    expect(await revertChange({ sessionId: id, path: '../x' })).toMatchObject({ ok: false });
    expect(await revertChange({ sessionId: 'bad id!', path: 'a.txt' })).toEqual({ ok: false, message: 'The request is not valid' });
  });

  it('shows the error of a bad subject and commits nothing, then commits with a good one', async () => {
    const id = await session();
    const before = git(repo, 'rev-parse', 'HEAD');
    const refused = await commitChanges({ sessionId: id, paths: ['a.txt'], message: 'feat: lower case subject' });
    expect(refused).toMatchObject({ ok: false, message: 'The commit message was refused', checkedBy: 'built-in' });
    expect(refused.errors?.join(' ')).toMatch(/capital letter/);
    expect(git(repo, 'rev-parse', 'HEAD')).toBe(before);

    const done = await commitChanges({ sessionId: id, paths: ['a.txt'], message: 'feat: Change a' });
    expect(done).toMatchObject({ ok: true, checkedBy: 'built-in' });
    expect(git(repo, 'show', '--name-only', '--format=', 'HEAD')).toBe('a.txt');
    // b.txt is still a change; a.txt is committed but still counts against the session start.
    const after = await readChanges(id);
    expect(after.ok && after.data.files.map((f) => f.path)).toEqual(['a.txt', 'b.txt']);
    const history = await readHistory(id);
    expect(history.ok && history.commits.map((c) => c.subject)).toEqual(['feat: Change a']);
  });

  it('suggests a Conventional Commit subject in Sentence case for the selected files', async () => {
    const id = await session();
    expect(await suggestCommit({ sessionId: id, paths: ['a.txt'] })).toEqual({ subject: 'feat: Update a' });
    expect(await suggestCommit({ sessionId: id, paths: [] })).toEqual({ subject: '' });
    expect(await suggestCommit({ sessionId: 'missing', paths: ['a.txt'] })).toEqual({ subject: '' });
  });

  it('turns away a request that is not from this machine', async () => {
    const id = await session();
    hostHeader.value = 'evil.example:3456';
    expect(await revertChange({ sessionId: id, path: 'a.txt' })).toMatchObject({ ok: false });
    expect(readFileSync(path.join(repo, 'a.txt'), 'utf8')).toBe('one\nchanged\n');
  });
});
