import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase } from '../client.js';
import { backfillSessionFiles, formatBackfill } from './backfillFiles.js';

function setup() {
  const home = mkdtempSync(path.join(tmpdir(), 'acc-backfill-'));
  const repo = path.join(home, 'repo');
  mkdirSync(repo);
  const db = openDatabase(path.join(home, 'acc.db'));
  const sql = db.$sqlite;
  sql.exec(`INSERT INTO workspaces (id, path, delivery, content_mode, updated_at) VALUES ('app', '${repo}', 'local', 'hybrid', 'x')`);
  const session = (id: string, started: string) =>
    sql.exec(
      `INSERT INTO agent_sessions (id, target_id, native_id, workspace_id, machine_id, started_at, last_event_at, status) VALUES ('${id}', 'cursor', '${id}', 'app', 'm1', '${started}', '${started}', 'ended')`
    );
  const event = (session_id: string, seq: number, ts: string, type: string, p: string | null, meta: string | null) =>
    sql
      .prepare('INSERT INTO agent_events (id, session_id, seq, ts, type, native, path, meta_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(`${session_id}-${seq}`, session_id, seq, ts, type, 'n', p, meta);
  const files = (id: string) => sql.prepare('SELECT path, edits, added, removed FROM agent_session_files WHERE session_id = ? ORDER BY path').all(id);
  return { home, repo, db, session, event, files };
}

describe('backfillSessionFiles', () => {
  it('fills files from events and git, and a second run changes nothing', () => {
    const { repo, db, session, event, files } = setup();
    session('s1', '2026-01-01T10:00:00.000Z');
    event('s1', 1, '2026-01-01T10:00:01.000Z', 'file.edit', 'src/a.ts', '{"added":3,"removed":1}');
    event('s1', 2, '2026-01-01T10:00:05.000Z', 'file.edit', 'src/a.ts', '{"added":2}');
    event('s1', 3, '2026-01-01T10:00:06.000Z', 'file.edit', '<outside>/etc/x', null);
    writeFileSync(path.join(repo, 'x.txt'), 'x');
    const gitFiles = () => [{ path: 'sh.txt', added: 4, removed: 0, at: Date.parse('2026-01-01T10:00:03.000Z') }];

    const dry = backfillSessionFiles(db, { dryRun: true, gitFiles });
    expect(dry).toMatchObject({ sessions: 1, changedSessions: 1, fromEvents: 1, fromGit: 1, dryRun: true });
    expect(files('s1')).toEqual([]);

    const first = backfillSessionFiles(db, { gitFiles });
    expect(first).toMatchObject({ fromEvents: 1, fromGit: 1 });
    expect(files('s1')).toEqual([
      { path: 'sh.txt', edits: 0, added: 4, removed: 0 },
      { path: 'src/a.ts', edits: 2, added: 5, removed: 1 },
    ]);

    const second = backfillSessionFiles(db, { gitFiles });
    expect(second).toMatchObject({ changedSessions: 0, fromEvents: 0, fromGit: 0 });
    expect(files('s1')).toHaveLength(2);
    expect(formatBackfill(second)).toContain('0 changed');
    closeDatabase(db);
  });

  it('never overwrites a row that has real edits, and upgrades a git-only row', () => {
    const { db, session, event, files } = setup();
    session('s1', '2026-01-01T10:00:00.000Z');
    event('s1', 1, '2026-01-01T10:00:01.000Z', 'file.edit', 'a.ts', '{"added":1}');
    db.$sqlite.exec("INSERT INTO agent_session_files VALUES ('s1', 'a.ts', 0, 9, 9, 0, 0, 'x', 'x')");
    db.$sqlite.exec("INSERT INTO agent_session_files VALUES ('s1', 'kept.ts', 7, 1, 1, 0, 0, 'x', 'x')");
    event('s1', 2, '2026-01-01T10:00:02.000Z', 'file.edit', 'kept.ts', '{"added":100}');
    backfillSessionFiles(db, { gitFiles: () => [{ path: 'kept.ts', added: 50, removed: 0, at: 0 }] });
    expect(files('s1')).toEqual([
      { path: 'a.ts', edits: 1, added: 1, removed: null },
      { path: 'kept.ts', edits: 7, added: 1, removed: 1 },
    ]);
    closeDatabase(db);
  });

  it('filters by session and by since, and skips git when the repo folder is gone', () => {
    const { db, session, event, files } = setup();
    session('old', '2025-01-01T00:00:00.000Z');
    session('new', '2026-06-01T00:00:00.000Z');
    event('old', 1, '2025-01-01T00:00:01.000Z', 'file.edit', 'o.ts', null);
    event('new', 1, '2026-06-01T00:00:01.000Z', 'file.edit', 'n.ts', null);
    expect(backfillSessionFiles(db, { sessionId: 'old', gitFiles: () => [] })).toMatchObject({ sessions: 1, fromEvents: 1 });
    expect(files('new')).toEqual([]);
    expect(backfillSessionFiles(db, { since: '2026-01-01T00:00:00.000Z', gitFiles: () => [] })).toMatchObject({ sessions: 1, fromEvents: 1 });
    expect(files('new')).toEqual([{ path: 'n.ts', edits: 1, added: null, removed: null }]);
    db.$sqlite.exec("UPDATE workspaces SET path = '/nonexistent/acc-backfill'");
    expect(backfillSessionFiles(db, { gitFiles: () => [{ path: 'z', added: 1, removed: 1, at: 0 }] })).toMatchObject({ noRepo: 2, fromGit: 0 });
    closeDatabase(db);
  });
});

describe('backfillSessionFiles while the database is busy', () => {
  it('finishes when another process holds the write lock for about a second', async () => {
    const { home, repo, db, session, files } = setup();
    session('s1', '2026-01-01T10:00:00.000Z');
    session('s2', '2026-01-02T10:00:00.000Z');
    const file = path.join(home, 'acc.db');
    const holder = spawn(
      process.execPath,
      [
        '-e',
        `const { DatabaseSync } = require('node:sqlite');
         const db = new DatabaseSync(process.argv[1]);
         db.exec('BEGIN IMMEDIATE');
         process.stdout.write('locked\\n');
         setTimeout(() => { db.exec('COMMIT'); db.close(); }, 1000);`,
        file,
      ],
      { stdio: ['ignore', 'pipe', 'inherit'] }
    );
    await new Promise<void>((resolve) => holder.stdout.once('data', () => resolve()));
    const done: Array<[number, number]> = [];
    const gitFiles = () => [{ path: 'sh.txt', added: 1, removed: 0, at: Date.parse('2026-01-01T10:00:03.000Z') }];
    const started = Date.now();
    const result = backfillSessionFiles(db, { gitFiles, busyTimeoutMs: 5000, onProgress: (n, t) => done.push([n, t]) });
    expect(Date.now() - started).toBeGreaterThanOrEqual(500);
    expect(result).toMatchObject({ sessions: 2, changedSessions: 2, fromGit: 2 });
    expect(files('s1')).toHaveLength(1);
    expect(files('s2')).toHaveLength(1);
    expect(repo).toBeTruthy();
    await new Promise((resolve) => holder.once('exit', resolve));
    closeDatabase(db);
  });

  it('retries a locked session write and then throws the real error', () => {
    const { db, session } = setup();
    session('s1', '2026-01-01T10:00:00.000Z');
    const waits: number[] = [];
    const gitFiles = () => [{ path: 'a.txt', added: 1, removed: 0, at: Date.parse('2026-01-01T10:00:03.000Z') }];
    const other = openDatabase(db.$sqlite.location()!);
    other.$sqlite.exec('BEGIN IMMEDIATE');
    expect(() => backfillSessionFiles(db, { gitFiles, busyTimeoutMs: 0, sleep: (ms) => waits.push(ms) })).toThrow(/locked/);
    expect(waits).toEqual([250, 500, 1000]);
    other.$sqlite.exec('ROLLBACK');
    closeDatabase(other);
    closeDatabase(db);
  });

  it('reports progress every 50 sessions', () => {
    const { db, session } = setup();
    for (let i = 0; i < 120; i += 1) session(`s${i}`, `2026-01-01T10:${String(i % 60).padStart(2, '0')}:00.000Z`);
    const seen: number[] = [];
    backfillSessionFiles(db, { gitFiles: () => [], onProgress: (n) => seen.push(n) });
    expect(seen).toEqual([50, 100]);
    closeDatabase(db);
  });
});
