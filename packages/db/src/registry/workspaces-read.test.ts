import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase, type AccDatabase } from '../index.js';
import { readWorkspacesCore } from './workspaces-read.js';

let dir: string;
let db: AccDatabase;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'acc-ws-core-'));
  db = openDatabase(path.join(dir, 'acc.db'));
});
afterEach(() => {
  closeDatabase(db);
  rmSync(dir, { recursive: true, force: true });
});

const run = (sql: string, ...args: (string | number | null)[]) => db.$sqlite.prepare(sql).run(...args);

function seed(): void {
  run("INSERT INTO workspaces (id, path, delivery, content_mode, updated_at) VALUES ('a', '/w/a', 'local', 'hybrid', 't')");
  run("INSERT INTO workspaces (id, path, delivery, content_mode, updated_at, disabled_at, project_only) VALUES ('b', '/w/b', 'local', 'files', 't', 'x', 1)");
  run(
    "INSERT INTO sync_runs (id, workspace_id, machine_id, rules_version, content_mode, result, started_at) VALUES ('r1', 'a', 'm1', '1', 'hybrid', 'ok', '2026-01-01')"
  );
  run(
    "INSERT INTO sync_runs (id, workspace_id, machine_id, rules_version, content_mode, result, started_at) VALUES ('r2', 'a', 'm2', '2', 'hybrid', 'ok', '2026-02-01')"
  );
  const file = (ws: string, p: string, target: string, runId: string, status: string) =>
    run(
      'INSERT INTO managed_files (workspace_id, path, target_id, sync_run_id, scope, hash, status) VALUES (?, ?, ?, ?, ?, ?, ?)',
      ws,
      p,
      target,
      runId,
      'repo',
      'h',
      status
    );
  file('a', 'one.md', 'cursor', 'r2', 'managed');
  file('a', 'two.md', 'kiro', 'r2', 'drift');
  file('a', 'three.md', 'kiro', 'r1', 'skipped-existing');
  file('b', 'four.md', 'codex', 'r1', 'managed');
  const event = (id: string, ws: string, p: string, resolved: string | null) =>
    run(
      "INSERT INTO drift_events (id, workspace_id, machine_id, path, expected_hash, actual_hash, detected_by, resolved_at) VALUES (?, ?, 'm1', ?, 'e', 'x', 'detected', ?)",
      id,
      ws,
      p,
      resolved
    );
  event('d1', 'a', 'two.md', null);
  event('d2', 'a', 'gone.md', '2026-03-01');
  event('d3', 'b', 'four.md', null);
}

describe('readWorkspacesCore', () => {
  it('is empty for an empty database', () => {
    expect(readWorkspacesCore(db)).toEqual({ ids: [], workspaces: [], runs: [], drift: [], driftFiles: [], targets: [] });
  });

  it('counts files per workspace and target in SQL', () => {
    seed();
    const core = readWorkspacesCore(db);
    expect(core.ids.sort()).toEqual(['a', 'b']);
    expect(core.workspaces.find((w) => w.id === 'a')).toEqual({
      id: 'a',
      path: '/w/a',
      delivery: 'local',
      contentMode: 'hybrid',
      disabled: false,
      projectOnly: false,
      files: 3,
      managed: 1,
      drift: 1,
      skipped: 1,
      adapters: ['cursor', 'kiro'],
    });
    expect(core.workspaces.find((w) => w.id === 'b')).toMatchObject({ disabled: true, projectOnly: true, adapters: ['codex'] });
    expect(core.runs.map((r) => [r.id, r.files])).toEqual([
      ['r2', 2],
      ['r1', 2],
    ]);
    expect(core.driftFiles).toEqual([{ workspaceId: 'a', path: 'two.md' }]);
    expect(core.drift.find((d) => d.id === 'd1')?.targetId).toBe('kiro');
    expect(core.drift.find((d) => d.id === 'd2')?.targetId).toBeNull();
    expect([...core.targets].sort((x, y) => x.id.localeCompare(y.id))).toEqual([
      { id: 'codex', workspaces: 1, drift: 0 },
      { id: 'cursor', workspaces: 1, drift: 0 },
      { id: 'kiro', workspaces: 1, drift: 1 },
    ]);
  });

  it('narrows rows, runs and drift to one workspace but keeps every id', () => {
    seed();
    const core = readWorkspacesCore(db, { workspaceId: 'b' });
    expect(core.ids.sort()).toEqual(['a', 'b']);
    expect(core.workspaces.map((w) => w.id)).toEqual(['b']);
    expect(core.runs).toEqual([]);
    expect(core.drift.map((d) => d.id)).toEqual(['d3']);
    expect(core.driftFiles).toEqual([]);
    expect(readWorkspacesCore(db, { workspaceId: 'missing' }).workspaces).toEqual([]);
  });

  it('runs a fixed number of statements however many files exist', () => {
    seed();
    let queries = 0;
    readWorkspacesCore(db, { onQuery: () => queries++ });
    expect(queries).toBe(7);
  });
});
