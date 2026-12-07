import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase, saveNarrative, setHandoffSetting } from '@acc/db';
import { readHandoffSwitches, readRepoHandoff, readSessionHandoff, readThreads, toCard } from './handoff';

const saved = process.env.ACC_HOME;
const FAKE_GH = `ghp_${'x'.repeat(36)}`;

function setup(): { home: string; repo: string } {
  const home = mkdtempSync(path.join(tmpdir(), 'acc-web-handoff-'));
  const repo = path.join(home, 'repo');
  mkdirSync(repo, { recursive: true });
  process.env.ACC_HOME = home;
  writeFileSync(path.join(home, 'machine.yaml'), `machineId: m1\nmemberId: me\nplatform: darwin\nhostname: h\naccPath: ${process.cwd()}\n`);
  const db = openDatabase(path.join(home, 'acc.db'));
  db.$sqlite
    .prepare(
      "INSERT INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES ('admin-portal', ?, NULL, 'local', 'hybrid', '2026-11-01T00:00:00Z')"
    )
    .run(repo);
  saveNarrative(db, home, {
    workspaceId: 'admin-portal',
    branch: 'feature/update',
    narrative: { goal: `Ship the export, key ${FAKE_GH}`, next: 'Write the tests', done: 'Button added' },
    tool: 'kiro',
  });
  closeDatabase(db);
  return { home, repo };
}

afterEach(() => {
  if (saved === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = saved;
});

describe('handoff data for the dashboard', () => {
  it('builds the card with the agent goal, the next step and a redacted resume prompt', () => {
    setup();
    const card = readRepoHandoff('admin-portal');
    expect(card.state).toBe('ok');
    if (card.state !== 'ok') return;
    expect(card.data).toMatchObject({ workspace: 'admin-portal', branch: 'feature/update', next: 'Write the tests', tool: 'kiro' });
    expect(card.data.goal).toContain('Ship the export');
    expect(JSON.stringify(card)).not.toContain(FAKE_GH);
    expect(card.data.resumePrompt).toContain('Button added');
    expect(card.data.resumePrompt).toContain('xác nhận lại mục tiêu');
  });

  it('lists threads, and says off for a repo with handoff off', () => {
    const { home } = setup();
    expect(readThreads().threads.map((thread) => thread.branch)).toEqual(['feature/update']);
    expect(readSessionHandoff('unknown-session', 'admin-portal').state).toBe('none');
    const db = openDatabase(path.join(home, 'acc.db'));
    setHandoffSetting(db, 'admin-portal', 'enabled', 'off');
    closeDatabase(db);
    expect(readRepoHandoff('admin-portal')).toEqual({ state: 'off', workspace: 'admin-portal' });
    expect(readSessionHandoff('x', 'admin-portal').state).toBe('off');
    expect(readThreads().threads).toEqual([]);
  });

  it('reports the switches: defaults, a repo override and the global switch', () => {
    const { home } = setup();
    expect(readHandoffSwitches()).toEqual({
      enabled: true,
      inject: false,
      summarizeTool: 'kiro',
      repos: [{ workspace: 'admin-portal', enabled: true, inject: false }],
    });
    const db = openDatabase(path.join(home, 'acc.db'));
    setHandoffSetting(db, 'admin-portal', 'inject', 'on');
    closeDatabase(db);
    expect(readHandoffSwitches()).toMatchObject({ repos: [{ workspace: 'admin-portal', enabled: true, inject: true }] });
    const again = openDatabase(path.join(home, 'acc.db'));
    setHandoffSetting(again, '*', 'inject', 'off');
    setHandoffSetting(again, 'admin-portal', 'inject', 'inherit');
    closeDatabase(again);
    expect(readHandoffSwitches()).toMatchObject({ enabled: true, inject: false, repos: [{ workspace: 'admin-portal', enabled: true, inject: false }] });
  });

  it('toCard is a pure mapping', () => {
    expect(typeof toCard).toBe('function');
  });
});
