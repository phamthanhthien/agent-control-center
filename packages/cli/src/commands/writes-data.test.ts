import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AcpRecorder, closeDatabase, handoffSettings, openDatabase, readBudgetThresholds, readMemorySettings, type AccDatabase } from '@acc/db';
import { initAcc } from './engine.js';
import { createWriteServices } from './writes-data.js';

const saved = { acc: process.env.ACC_HOME, home: process.env.HOME };
const roots: string[] = [];

function setup(): { home: string; repo: string } {
  const root = mkdtempSync(path.join(tmpdir(), 'acc-writes-'));
  roots.push(root);
  const repo = path.join(root, 'repo');
  mkdirSync(path.join(root, 'home'), { recursive: true });
  mkdirSync(repo, { recursive: true });
  const home = path.join(root, 'acc-home');
  process.env.ACC_HOME = home;
  process.env.HOME = path.join(root, 'home');
  initAcc(process.cwd());
  read(home, (db) =>
    db.$sqlite
      .prepare(
        "INSERT INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES ('app', ?, NULL, 'local', 'hybrid', '2026-11-01T00:00:00Z')"
      )
      .run(repo)
  );
  return { home, repo };
}

function read<T>(home: string, fn: (db: AccDatabase) => T): T {
  const db = openDatabase(path.join(home, 'acc.db'));
  try {
    return fn(db);
  } finally {
    closeDatabase(db);
  }
}

afterEach(() => {
  if (saved.acc === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = saved.acc;
  if (saved.home === undefined) delete process.env.HOME;
  else process.env.HOME = saved.home;
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('server write services', () => {
  it('save and reset the budget limits', async () => {
    const { home } = setup();
    const writes = createWriteServices(home);
    await writes.saveBudgetLimits({ rules: 1000, skills: 2000, total: 3000, bundleSkills: 4 });
    expect(read(home, readBudgetThresholds)).toEqual({ rules: 1000, skills: 2000, total: 3000, bundleSkills: 4 });
    await writes.resetBudgetLimits();
    expect(read(home, readBudgetThresholds)).not.toEqual({ rules: 1000, skills: 2000, total: 3000, bundleSkills: 4 });
  });

  it('add, bulk-change and report a refused memory', async () => {
    const { home } = setup();
    const writes = createWriteServices(home);
    const added = await writes.memoryItem({
      op: 'add',
      text: 'Use pnpm for every install.',
      type: 'convention',
      scope: 'repo',
      workspace: 'app',
      pending: true,
    });
    expect(added.ok).toBe(true);
    const id = added.ok && added.result.op === 'add' ? added.result.id : '';
    expect(await writes.memoryBulk('approve', [id])).toEqual({ ok: true, count: 1 });
    const missing = await writes.memoryBulk('pin', ['MISSING123']);
    expect(missing.ok).toBe(false);
  });

  it('store memory and handoff switches', async () => {
    const { home } = setup();
    const writes = createWriteServices(home);
    await writes.setMemorySwitch('*', 'confirmed_only', false);
    await writes.setMemorySetting('app', 'daily_llm_limit', 7);
    const settings = read(home, (db) => readMemorySettings(db, home));
    expect(settings.global.confirmedOnly).toBe(false);
    expect(settings.repos.find((row) => row.workspaceId === 'app')?.dailyLlmLimit).toBe(7);
    await writes.saveSetting({ op: 'handoff-switch', workspaceId: 'app', key: 'inject', value: 'off' });
    expect(read(home, (db) => handoffSettings(db, 'app')).inject).toBe(false);
  });

  it('preview and commit a memory import, and refuse an unknown repo', async () => {
    const { home } = setup();
    const writes = createWriteServices(home);
    const content = '- Run the tests twice before a release.\n';
    const preview = await writes.memoryImport({ mode: 'preview', content, fileName: 'notes.md', format: 'markdown', scope: 'global' });
    expect(preview).toMatchObject({ ok: true, mode: 'preview', preview: { counts: { create: 1 } } });
    const commit = await writes.memoryImport({ mode: 'commit', content, fileName: 'notes.md', format: 'markdown', scope: 'global' });
    expect(commit).toMatchObject({ ok: true, mode: 'commit', result: { created: 1 } });
    const unknown = await writes.memoryImport({ mode: 'preview', content, format: 'repo', workspace: 'nope' });
    expect(unknown).toEqual({ ok: false, message: 'Unknown repo nope' });
  });

  it('turn a workspace off and on, and say false for an unknown one', async () => {
    const { home } = setup();
    const writes = createWriteServices(home);
    expect(await writes.setWorkspaceEnabled('app', false)).toBe(true);
    expect(read(home, (db) => db.$sqlite.prepare("SELECT disabled_at FROM workspaces WHERE id = 'app'").get())).not.toEqual({ disabled_at: null });
    expect(await writes.setWorkspaceEnabled('app', true)).toBe(true);
    expect(await writes.setWorkspaceEnabled('missing', true)).toBe(false);
    expect(await writes.syncWorkspace('missing', false)).toEqual({ ok: false, message: 'Unknown workspace: missing' });
  });

  it('delete an ended Agents-page session, with the option for its children, and refuse an unknown id', async () => {
    const { home, repo } = setup();
    const writes = createWriteServices(home);
    const id = read(
      home,
      (db) => AcpRecorder.start(db, home, { workspaceId: 'app', machineId: 'm1', target: 'kiro', nativeId: 'n1', cwd: repo, now: Date.now() }).id
    );
    read(home, (db) => db.$sqlite.prepare("UPDATE agent_sessions SET status = 'ended' WHERE id = ?").run(id));
    const result = await writes.deleteSessions([id, 'ghost'], { withChildren: true });
    expect(result.deleted).toEqual([id]);
    expect(result.refused).toEqual([{ id: 'ghost', reason: 'unknown' }]);
    expect(read(home, (db) => db.$sqlite.prepare('SELECT COUNT(*) AS n FROM agent_sessions WHERE id = ?').get(id))).toEqual({ n: 0 });
  });
});
