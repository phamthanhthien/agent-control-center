import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { acpEnabled, doctorReport, pageSwitchData, readSwitchDataForServer } from '@acc/cli';
import { closeDatabase, openDatabase, workspaces } from '@acc/db';
import { createContainer } from '@acc/server/container';
import { stopServer, waitForServer } from '@acc/server/control';
import { runServer } from '@acc/server/lifecycle';
import { createReadServices, type ReadServices } from '@acc/server/reads';
import { readDashboard, readShellData, searchEntries } from './dashboard';
import { readHealth } from './health';
import { readMonitor } from './monitor';
import { readLiveStamp, readSessionsPage, readStreamRows } from './sessions';
import { readMode } from './read-mode';
import { readSwitchData } from './switches';

const saved = { home: process.env.ACC_HOME, root: process.env.ACC_ROOT, mode: process.env.ACC_READ_MODE };
const BASE = 'schemaVersion: 1\nrulesVersion: 1.0.0\nowner: team\nsource: { type: local }\n';
let home: string;
let root: string;

beforeEach(async () => {
  root = realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-web-read-root-')));
  home = realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-web-read-home-')));
  mkdirSync(path.join(root, 'registry', 'mcp'), { recursive: true });
  writeFileSync(
    path.join(root, 'acc.config.yaml'),
    `${BASE}targets:\n  - { id: kiro, use: builtin:kiro, enabled: true }\n  - { id: cursor, use: builtin:cursor, enabled: true }\n  - { id: hermes, use: builtin:hermes, enabled: false }\n`
  );
  writeFileSync(path.join(root, 'registry', 'mcp', 'servers.yaml'), 'servers:\n  codegraph:\n    command: codegraph\n');
  symlinkSync(path.join(process.cwd(), 'packages'), path.join(root, 'packages'), 'junction');
  writeFileSync(path.join(home, 'machine.yaml'), `machineId: m1\nmemberId: me\nplatform: darwin\nhostname: h\naccPath: ${root}\n`);
  process.env.ACC_HOME = home;
  process.env.ACC_ROOT = root;
  delete process.env.ACC_READ_MODE;
  const db = openDatabase(path.join(home, 'acc.db'));
  await db.insert(workspaces).values({ id: 'w1', path: '/tmp/w1', delivery: 'files', contentMode: 'files', updatedAt: '2026-01-01T00:00:00.000Z' });
  closeDatabase(db);
});

afterEach(() => {
  for (const [key, value] of [
    ['ACC_HOME', saved.home],
    ['ACC_ROOT', saved.root],
    ['ACC_READ_MODE', saved.mode],
  ] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

const realReads = (): ReadServices =>
  createReadServices({
    home,
    root,
    doctor: () => doctorReport(root),
    acp: acpEnabled,
    switches: (offset, limit) => pageSwitchData(readSwitchDataForServer(root), offset, limit),
  });

describe('read mode', () => {
  it('defaults to direct and only the exact value server turns it on', () => {
    expect(readMode({})).toBe('direct');
    expect(readMode({ ACC_READ_MODE: 'Server' })).toBe('direct');
    expect(readMode({ ACC_READ_MODE: 'server' })).toBe('server');
  });

  it('reads the same values from the server services as the direct reads (parity)', async () => {
    const reads = realReads();
    expect(await reads.summary()).toEqual(await readDashboard());
    expect(await reads.search()).toEqual(await searchEntries());
    const shell = await readShellData();
    const served = await reads.shell();
    expect({ ...served, enabledTargets: shell.enabledTargets }).toEqual(shell);
    expect(served.enabledTargets).toEqual(['kiro', 'cursor']);
    const direct = await readHealth(new Date('2026-03-04T10:00:00.000Z'));
    const viaReads = await createReadServices({
      home,
      root,
      doctor: () => doctorReport(root),
      acp: acpEnabled,
      now: () => new Date('2026-03-04T10:00:00.000Z'),
    }).health();
    expect(viaReads).toEqual(direct);
  });

  it('falls back to the direct read when no server runs', async () => {
    process.env.ACC_READ_MODE = 'server';
    const dashboard = await readDashboard();
    expect(dashboard.repos.map((repo) => repo.id)).toEqual(['w1']);
  });

  it('takes the answer from a running server in server mode and from the database in direct mode', async () => {
    const marker = { repos: [], runs: [], events: [] };
    const reads: ReadServices = {
      ...realReads(),
      summary: async () => ({ ...marker, repos: [{ ...(await realReads().summary()).repos[0]!, id: 'from-server' }] }),
    };
    const container = createContainer({ home, schemaVersion: 'test', appVersion: 'test' });
    const stopped = runServer(container, { home, appVersion: 'test', reads });
    try {
      await waitForServer(home);
      process.env.ACC_READ_MODE = 'server';
      expect((await readDashboard()).repos.map((repo) => repo.id)).toEqual(['from-server']);
      process.env.ACC_READ_MODE = 'direct';
      expect((await readDashboard()).repos.map((repo) => repo.id)).toEqual(['w1']);
    } finally {
      await stopServer(home);
      await stopped;
    }
  });

  it('serves the Sessions page and the live stamps from a running server, same as the direct read', async () => {
    const db = openDatabase(path.join(home, 'acc.db'));
    const insert = db.$sqlite.prepare(
      `INSERT INTO agent_sessions (id, target_id, native_id, inferred, surface, workspace_id, machine_id, member_id, started_at, last_event_at, status, turns, tool_calls)
       VALUES (?, 'kiro', ?, 0, 'cli', 'w1', 'm1', 'me', ?, ?, 'ended', 1, 2)`
    );
    for (let i = 0; i < 55; i++) {
      const at = new Date(Date.now() - i * 60_000).toISOString();
      insert.run(`s${i}`, `s${i}`, at, at);
    }
    closeDatabase(db);
    const direct = await readSessionsPage({ page: '2', size: '50' });
    const directStamp = await readLiveStamp();
    const directOne = await readLiveStamp('s3');
    expect(direct.sessions).toHaveLength(5);
    const container = createContainer({ home, schemaVersion: 'test', appVersion: 'test' });
    const stopped = runServer(container, { home, appVersion: 'test', reads: realReads() });
    try {
      await waitForServer(home);
      process.env.ACC_READ_MODE = 'server';
      const served = await readSessionsPage({ page: '2', size: '50' });
      expect({ ...served, nowMs: 0 }).toEqual({ ...direct, nowMs: 0 });
      expect(await readLiveStamp()).toBe(directStamp);
      expect(await readLiveStamp('s3')).toBe(directOne);
      expect(await readLiveStamp('missing')).toBeNull();
    } finally {
      await stopServer(home);
      await stopped;
    }
  });

  it('reads timeline rows after a seq from a running server the same as directly', async () => {
    const db = openDatabase(path.join(home, 'acc.db'));
    const insert = db.$sqlite.prepare(
      `INSERT INTO agent_events (id, session_id, seq, ts, type, native, tool) VALUES (?, 's1', ?, ?, 'tool.call', 'n', 'Read')`
    );
    for (let i = 1; i <= 6; i++) insert.run(`e${i}`, i, new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString());
    closeDatabase(db);
    const direct = await readStreamRows('s1', 2, 3);
    expect(direct.rows.map((row) => row.seq)).toEqual([3, 4, 5]);
    const container = createContainer({ home, schemaVersion: 'test', appVersion: 'test' });
    const stopped = runServer(container, { home, appVersion: 'test', reads: realReads() });
    try {
      await waitForServer(home);
      process.env.ACC_READ_MODE = 'server';
      expect(await readStreamRows('s1', 2, 3)).toEqual(direct);
    } finally {
      await stopServer(home);
      await stopped;
    }
  });

  it('reads workspaces, runs and drift from SQL counts, the same directly and from a running server', async () => {
    const db = openDatabase(path.join(home, 'acc.db'));
    const sql = db.$sqlite;
    sql.prepare("INSERT INTO workspaces (id, path, delivery, content_mode, updated_at) VALUES ('w2', '/tmp/w2', 'files', 'files', 't')").run();
    sql
      .prepare(
        "INSERT INTO sync_runs (id, workspace_id, machine_id, rules_version, content_mode, result, started_at) VALUES ('r1', 'w1', 'm1', '1.0.0', 'files', 'ok', '2026-01-02')"
      )
      .run();
    const file = sql.prepare(
      "INSERT INTO managed_files (workspace_id, path, target_id, sync_run_id, scope, hash, status) VALUES ('w1', ?, ?, 'r1', 'repo', 'h', ?)"
    );
    file.run('a.md', 'kiro', 'managed');
    file.run('b.md', 'cursor', 'drift');
    file.run('c.md', 'cursor', 'skipped-existing');
    sql
      .prepare(
        "INSERT INTO drift_events (id, workspace_id, machine_id, path, expected_hash, actual_hash, detected_by) VALUES ('d1', 'w1', 'm1', 'b.md', 'e', 'x', 'detected')"
      )
      .run();
    closeDatabase(db);
    const strip = <T extends { nowMs: number }>(data: T): T => ({ ...data, nowMs: 0 });
    const direct = await readMonitor();
    expect(direct.repoIds.sort()).toEqual(['w1', 'w2']);
    expect(direct.repos.find((repo) => repo.id === 'w1')).toMatchObject({
      status: 'drift',
      drift: 1,
      managed: 2,
      skipped: 1,
      adapters: ['cursor', 'kiro'],
      lastMachine: 'm1',
    });
    expect(direct.runs).toMatchObject([{ id: 'r1', files: 3 }]);
    expect(direct.driftFiles).toEqual([{ workspaceId: 'w1', path: 'b.md' }]);
    expect(direct.drift).toMatchObject([{ id: 'd1', targetId: 'cursor' }]);
    expect(direct.targets.find((target) => target.id === 'cursor')).toMatchObject({ workspaces: 1, drift: 1 });
    const directOne = await readMonitor('w2');
    expect(directOne.repos.map((repo) => repo.id)).toEqual(['w2']);
    expect(directOne.repoIds.sort()).toEqual(['w1', 'w2']);
    expect(directOne.runs).toEqual([]);
    expect(directOne.driftFiles).toEqual([]);
    const container = createContainer({ home, schemaVersion: 'test', appVersion: 'test' });
    const stopped = runServer(container, { home, appVersion: 'test', reads: realReads() });
    try {
      await waitForServer(home);
      process.env.ACC_READ_MODE = 'server';
      expect(strip(await readMonitor())).toEqual(strip(direct));
      expect(strip(await readMonitor('w2'))).toEqual(strip(directOne));
      expect((await readMonitor('missing')).repos).toEqual([]);
    } finally {
      await stopServer(home);
      await stopped;
    }
  });

  it('serves the switch data in pages that join to the direct read (parity)', async () => {
    const direct = await readSwitchData();
    expect(direct.workspaces.map((item) => item.id)).toEqual(['w1']);
    const container = createContainer({ home, schemaVersion: 'test', appVersion: 'test' });
    const stopped = runServer(container, { home, appVersion: 'test', reads: realReads() });
    try {
      await waitForServer(home);
      process.env.ACC_READ_MODE = 'server';
      expect(await readSwitchData()).toEqual(direct);
    } finally {
      await stopServer(home);
      await stopped;
    }
  });
});
