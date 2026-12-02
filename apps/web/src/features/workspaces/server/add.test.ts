import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initAcc, syncRepo } from '@acc/cli';
import { closeDatabase, openDatabase } from '@acc/db';

const hostHeader = vi.hoisted(() => ({ value: '127.0.0.1:3456' as string | null }));
vi.mock('next/headers', () => ({ headers: async () => ({ get: (name: string) => (name === 'host' ? hostHeader.value : null) }) }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

import { addWorkspaceAction, browseFolders, loadAddOptions } from './actions';
import { addWorkspace, type SyncResult } from './add';

const previous = { acc: process.env.ACC_HOME, home: process.env.HOME, root: process.env.ACC_ROOT, profile: process.env.USERPROFILE };
const cwd = process.cwd();
let base = '';
let root = '';
let home = '';

function put(file: string, text: string): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}

function repo(...parts: string[]): string {
  const dir = path.join(home, ...parts);
  mkdirSync(dir, { recursive: true });
  execFileSync('git', ['init', '-q'], { cwd: dir });
  return dir;
}

function rows(): { id: string; path: string; profile_id: string | null; delivery: string }[] {
  const db = openDatabase(path.join(process.env.ACC_HOME!, 'acc.db'));
  try {
    return db.$sqlite.prepare('SELECT id, path, profile_id, delivery FROM workspaces ORDER BY id').all() as never;
  } finally {
    closeDatabase(db);
  }
}

beforeEach(() => {
  hostHeader.value = '127.0.0.1:3456';
  base = realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-add-')));
  root = path.join(base, 'registry-root');
  home = path.join(base, 'home');
  mkdirSync(home);
  process.env.ACC_HOME = path.join(base, 'acc-home');
  // homedir() reads HOME (POSIX) or USERPROFILE (Windows), which the actions use as the browsing limit.
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  delete process.env.ACC_ROOT;
  put(
    path.join(root, 'acc.config.yaml'),
    'schemaVersion: 1\nrulesVersion: 1.0.0\nowner: me\nsource: { type: local, path: . }\ndefaults: { delivery: local, scope: workspace, contentMode: hybrid }\ntargets:\n  - { id: cursor, use: builtin:cursor, enabled: true }\n  - { id: kiro, use: builtin:kiro, enabled: false }\n'
  );
  put(
    path.join(root, 'registry/bootstrap/acc-bootstrap.md'),
    '---\nid: acc-bootstrap\ntitle: boot\nactivation: always\ncritical: true\nlocked: true\n---\nCall get_rules.\n'
  );
  // Two registry tools: one on by default, one off.
  const tool = (id: string, on: boolean): string =>
    `id: ${id}\nname: ${id}\ndescription: Tool ${id}\nversion: '1.0.0'\ndefault: ${on}\nkinds: [cli]\ninstall: { method: none }\n`;
  put(path.join(root, 'registry/tools/codegraph.yaml'), tool('codegraph', true));
  put(path.join(root, 'registry/tools/figma.yaml'), tool('figma', false));
  put(
    path.join(process.env.ACC_HOME, 'machine.yaml'),
    `machineId: m1\nmemberId: me\nplatform: darwin\nhostname: h\naccPath: ${root}\nprofiles:\n  mine:\n    include: { tags: [base] }\n`
  );
  process.chdir(root);
  initAcc(root);
});

afterEach(() => {
  process.chdir(cwd);
  for (const [key, value] of [
    ['ACC_HOME', previous.acc],
    ['HOME', previous.home],
    ['ACC_ROOT', previous.root],
    ['USERPROFILE', previous.profile],
  ] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  rmSync(base, { recursive: true, force: true });
});

const fakeSync = () => vi.fn(async (repoPath: string): Promise<SyncResult> => ({ workspaceId: path.basename(repoPath), dryRun: false, files: [] }));

describe('addWorkspace', () => {
  it('registers the repo with delivery and profile, then syncs exactly once', async () => {
    const dir = repo('code', 'shop');
    const sync = fakeSync();
    const res = await addWorkspace({ path: dir, delivery: 'commit', profile: 'mine' }, { home, sync });
    expect(res).toMatchObject({ ok: true, id: 'shop', delivery: 'commit', profile: 'mine' });
    expect(sync).toHaveBeenCalledTimes(1);
    // No tool list in the input: the registry defaults are on.
    expect(sync).toHaveBeenCalledWith(dir, { delivery: 'commit', tools: ['codegraph'] });
    expect(rows()).toEqual([{ id: 'shop', path: dir, profile_id: 'mine', delivery: 'commit' }]);
  });

  it('resolves a folder inside the repo to the repo root', async () => {
    const dir = repo('shop');
    mkdirSync(path.join(dir, 'src'));
    const sync = fakeSync();
    const res = await addWorkspace({ path: path.join(dir, 'src'), delivery: 'local', profile: null }, { home, sync });
    expect(res).toMatchObject({ ok: true, id: 'shop', path: dir });
    expect(sync).toHaveBeenCalledWith(dir, { delivery: 'local', tools: ['codegraph'] });
  });

  it('offers the registry tools with their defaults', async () => {
    const res = await loadAddOptions();
    expect(res.ok && res.options.tools.map((item) => [item.id, item.default])).toEqual([
      ['codegraph', true],
      ['figma', false],
    ]);
  });

  it('passes the ticked tools to the sync, an empty list included', async () => {
    const dir = repo('shop');
    const sync = fakeSync();
    await addWorkspace({ path: dir, delivery: 'local', profile: null, tools: ['figma'] }, { home, sync });
    expect(sync).toHaveBeenCalledWith(dir, { delivery: 'local', tools: ['figma'] });
    const other = repo('other');
    await addWorkspace({ path: other, delivery: 'local', profile: null, tools: [] }, { home, sync });
    expect(sync).toHaveBeenLastCalledWith(other, { delivery: 'local', tools: [] });
  });

  it('refuses a duplicate repo and a duplicate id without syncing or writing', async () => {
    const one = repo('one', 'app');
    const two = repo('two', 'app');
    const sync = fakeSync();
    expect((await addWorkspace({ path: one, delivery: 'local', profile: null }, { home, sync })).ok).toBe(true);
    const again = await addWorkspace({ path: one, delivery: 'local', profile: null }, { home, sync });
    expect(again).toMatchObject({ ok: false, code: 'registered', otherId: 'app' });
    const taken = await addWorkspace({ path: two, delivery: 'local', profile: null }, { home, sync });
    expect(taken).toMatchObject({ ok: false, code: 'id-taken', id: 'app', otherPath: one });
    expect(taken.ok === false && taken.message).toContain('already uses this folder name');
    expect(sync).toHaveBeenCalledTimes(1);
    expect(rows()).toHaveLength(1);
  });

  it('refuses a non-git folder, a path outside home and an unknown profile', async () => {
    mkdirSync(path.join(home, 'plain'));
    const sync = fakeSync();
    expect(await addWorkspace({ path: path.join(home, 'plain'), delivery: 'local', profile: null }, { home, sync })).toMatchObject({
      ok: false,
      code: 'not-git',
    });
    expect(await addWorkspace({ path: base, delivery: 'local', profile: null }, { home, sync })).toMatchObject({ ok: false, code: 'outside-home' });
    const dir = repo('shop');
    expect(await addWorkspace({ path: dir, delivery: 'local', profile: 'ghost' }, { home, sync })).toMatchObject({ ok: false, code: 'bad-profile' });
    expect(sync).not.toHaveBeenCalled();
    expect(rows()).toEqual([]);
  });

  it('removes the row again when the sync throws', async () => {
    const dir = repo('shop');
    const res = await addWorkspace({ path: dir, delivery: 'local', profile: null }, { home, sync: async () => Promise.reject(new Error('disk full')) });
    expect(res).toMatchObject({ ok: false, code: 'sync-failed', message: 'disk full' });
    expect(rows()).toEqual([]);
  });

  it('runs the real sync: files written, and the stored delivery survives a later sync', async () => {
    const dir = repo('shop');
    const res = await addWorkspace({ path: dir, delivery: 'commit', profile: null }, { home });
    expect(res.ok && res.written).toBeGreaterThan(0);
    expect(res.ok && res.trackedSkipped).toBe(0);
    await syncRepo(dir);
    expect(rows()).toEqual([{ id: 'shop', path: dir, profile_id: null, delivery: 'commit' }]);
  });
});

describe('server actions', () => {
  it('addWorkspaceAction rejects a non-local Host and writes nothing', async () => {
    const dir = repo('shop');
    hostHeader.value = 'evil.example.com';
    const res = await addWorkspaceAction({ path: dir, delivery: 'local', profile: null });
    expect(res.ok).toBe(false);
    expect(res.ok === false && res.message).toContain('127.0.0.1');
    expect(rows()).toEqual([]);
  });

  it('browseFolders and loadAddOptions reject a non-local Host', async () => {
    hostHeader.value = 'evil.example.com';
    expect(await browseFolders(null, false)).toMatchObject({ ok: false });
    expect(await loadAddOptions()).toMatchObject({ ok: false });
  });

  it('browseFolders lists the home folder and flags a registered repo', async () => {
    const dir = repo('shop');
    await addWorkspace({ path: dir, delivery: 'local', profile: null }, { home, sync: fakeSync() });
    const res = await browseFolders(null, false);
    expect(res.ok && res.entries).toMatchObject([{ name: 'shop', isRepoRoot: true, registeredId: 'shop' }]);
  });

  it('loadAddOptions returns profiles, default delivery and the machine-wide adapters', async () => {
    const res = await loadAddOptions();
    expect(res).toMatchObject({
      ok: true,
      options: {
        profiles: ['mine'],
        defaultDelivery: 'local',
        targets: [
          { id: 'cursor', enabled: true },
          { id: 'kiro', enabled: false },
        ],
      },
    });
  });

  it('addWorkspaceAction validates its input', async () => {
    expect(await addWorkspaceAction({ path: '', delivery: 'local', profile: null })).toMatchObject({ ok: false, code: 'invalid-path' });
    expect(await addWorkspaceAction({ path: home, delivery: 'bogus' as 'local', profile: null })).toMatchObject({ ok: false, code: 'invalid-path' });
  });

  it('addWorkspaceAction adds a repo and syncs it', async () => {
    const dir = repo('shop');
    const res = await addWorkspaceAction({ path: dir, delivery: 'local', profile: 'mine' });
    expect(res).toMatchObject({ ok: true, id: 'shop' });
    expect(rows()).toMatchObject([{ id: 'shop', profile_id: 'mine' }]);
  });
});
