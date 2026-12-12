import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeDatabase, openDatabase, saveNarrative } from '@acc/db';
import { createContainer } from '@acc/server/container';
import { stopServer, waitForServer } from '@acc/server/control';
import { runServer } from '@acc/server/lifecycle';
import { createReadServices } from '@acc/server/reads';
import { loadHandoffSwitches, loadRepoHandoff, loadSessionHandoff, loadThreads } from './handoff';

vi.mock('@acc/cli', () => ({ ingestNow: () => undefined }));

const saved = { home: process.env.ACC_HOME, mode: process.env.ACC_READ_MODE };
let home: string;

beforeEach(() => {
  home = realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-handoff-read-')));
  process.env.ACC_HOME = home;
  delete process.env.ACC_READ_MODE;
  writeFileSync(path.join(home, 'machine.yaml'), `machineId: m1\nmemberId: me\nplatform: darwin\nhostname: h\naccPath: ${process.cwd()}\n`);
  const db = openDatabase(path.join(home, 'acc.db'));
  db.$sqlite
    .prepare(
      "INSERT INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES ('app', ?, NULL, 'local', 'hybrid', '2026-11-01T00:00:00Z')"
    )
    .run(home);
  saveNarrative(db, home, { workspaceId: 'app', branch: 'feature/x', narrative: { goal: 'Ship it', next: 'Write tests', done: 'Button' }, tool: 'kiro' });
  closeDatabase(db);
});

afterEach(() => {
  rmSync(home, { recursive: true, force: true });
  for (const [key, value] of [
    ['ACC_HOME', saved.home],
    ['ACC_READ_MODE', saved.mode],
  ] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

/** The clock is read on each side; only the data has to match. */
function withoutClock<T>(value: T): T {
  return value && typeof value === 'object' && 'nowMs' in value ? { ...value, nowMs: 0 } : value;
}

async function readAll() {
  return {
    repo: withoutClock(await loadRepoHandoff('app')),
    session: withoutClock(await loadSessionHandoff('unknown', 'app')),
    threads: withoutClock(await loadThreads()),
    switches: await loadHandoffSwitches(),
  };
}

describe('handoff and threads reads', () => {
  it('come from a running server the same as from the database in this process (parity)', async () => {
    const direct = await readAll();
    expect(direct.repo).toMatchObject({ state: 'ok', data: { branch: 'feature/x', goal: 'Ship it' } });
    expect(direct.session).toEqual({ state: 'none', workspace: 'app' });
    expect(direct.threads.threads).toHaveLength(1);
    const container = createContainer({ home, schemaVersion: 'test', appVersion: 'test' });
    const reads = createReadServices({ home, root: home, doctor: () => [], acp: () => false });
    const stopped = runServer(container, { home, appVersion: 'test', reads });
    try {
      await waitForServer(home);
      process.env.ACC_READ_MODE = 'server';
      expect(await readAll()).toEqual(direct);
    } finally {
      await stopServer(home);
      await stopped;
    }
  });

  it('fall back to the direct read in server mode when no server runs', async () => {
    process.env.ACC_READ_MODE = 'server';
    expect((await loadThreads()).threads.map((thread) => thread.branch)).toEqual(['feature/x']);
    expect((await loadRepoHandoff('app')).state).toBe('ok');
  });
});
