import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AgentEvent } from '@acc/core';
import { closeDatabase, ingestSpool, listSessions, openDatabase, runDataMigrations } from './index.js';
import type { AccDatabase } from './index.js';

const NOW = Date.parse('2026-11-27T10:00:00.000Z');

function home(): { dir: string; file: string; repo: string } {
  const dir = mkdtempSync(path.join(tmpdir(), 'acc-mig-'));
  const repo = path.join(dir, 'repo');
  mkdirSync(path.join(repo, '.git'), { recursive: true });
  writeFileSync(path.join(repo, '.git', 'HEAD'), 'ref: refs/heads/main\n');
  return { dir, file: path.join(dir, 'acc.db'), repo };
}

/** A database as it was before the hygiene pass: no migration is recorded yet, so the next open runs them. */
function legacy(): { dir: string; file: string; db: AccDatabase } {
  const { dir, file, repo } = home();
  const db = openDatabase(file);
  const sqlite = db.$sqlite;
  sqlite
    .prepare("INSERT INTO workspaces (id, path, delivery, content_mode, updated_at) VALUES ('app', ?, 'local', 'hybrid', '2026-11-01T00:00:00Z')")
    .run(repo);
  const session = (id: string, target: string, native: string | null, surface: string, start: string, end: string | null): void => {
    sqlite
      .prepare(
        "INSERT INTO agent_sessions (id, target_id, native_id, surface, workspace_id, machine_id, started_at, last_event_at, ended_at, end_reason, status) VALUES (?, ?, ?, ?, 'app', 'm1', ?, ?, ?, ?, 'ended')"
      )
      .run(id, target, native, surface, start, end ?? start, end, end ? 'user_close' : null);
  };
  const event = (id: string, sid: string, seq: number, ts: string, type: string, native: string, tool: string | null, meta: string | null = null): void => {
    sqlite
      .prepare('INSERT INTO agent_events (id, session_id, seq, ts, type, native, tool, meta_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, sid, seq, ts, type, native, tool, meta);
  };
  // A Kiro IDE session with old per-segment shell rows: tool.call then three shell.exec at the same ms, then a real second call.
  session('kiro-ide', 'kiro', 'sess_abc', 'unknown', '2026-11-27T04:00:00.000Z', null);
  event('e1', 'kiro-ide', 1, '2026-11-27T04:00:01.000Z', 'tool.call', 'PostToolUse', 'execute_bash');
  event('e2', 'kiro-ide', 2, '2026-11-27T04:00:01.000Z', 'shell.exec', 'PostToolUse', 'execute_bash', '{"program":"cd"}');
  event('e3', 'kiro-ide', 3, '2026-11-27T04:00:01.001Z', 'shell.exec', 'PostToolUse', 'execute_bash', '{"program":"pnpm"}');
  event('e4', 'kiro-ide', 4, '2026-11-27T04:00:01.001Z', 'shell.exec', 'PostToolUse', 'execute_bash', '{"program":"grep"}');
  event('e5', 'kiro-ide', 5, '2026-11-27T04:00:09.000Z', 'tool.call', 'PostToolUse', 'execute_bash');
  event('e6', 'kiro-ide', 6, '2026-11-27T04:00:09.000Z', 'shell.exec', 'PostToolUse', 'execute_bash', '{"program":"ls"}');
  // A kiro-cli session keeps its surface; a Cursor ghost (end only) and a Cursor chat that really ran.
  session('kiro-cli', 'kiro', '2bcbc5d0-cd13-4b48-88a8-ef66f3ccb267', 'cli', '2026-11-27T05:00:00.000Z', null);
  session('ghost', 'cursor', '0c7699b5', 'unknown', '2026-11-27T07:36:46.687Z', '2026-11-27T07:36:46.687Z');
  event('g1', 'ghost', 1, '2026-11-27T07:36:46.687Z', 'session.end', 'sessionEnd', null, '{"turn":"t1"}');
  session('chat', 'cursor', 'ecfb2056', 'unknown', '2026-11-27T07:36:45.545Z', '2026-11-27T07:36:46.000Z');
  event('c1', 'chat', 1, '2026-11-27T07:36:45.545Z', 'session.start', 'sessionStart', null);
  event('c2', 'chat', 2, '2026-11-27T07:36:45.900Z', 'turn.start', 'beforeSubmitPrompt', null);
  // A session still open right now has only a start event: not a ghost.
  session('fresh', 'cursor', 'fresh-1', 'unknown', '2026-11-27T09:59:59.000Z', null);
  event('f1', 'fresh', 1, '2026-11-27T09:59:59.000Z', 'session.start', 'sessionStart', null);
  sqlite.exec('DELETE FROM data_migrations');
  return { dir, file, db };
}

describe('data migrations', () => {
  it('collapses old shell rows, removes ghosts, backfills the IDE surface and backs up first', () => {
    const { dir, file, db } = legacy();
    closeDatabase(db);
    const reopened = openDatabase(file);
    const sqlite = reopened.$sqlite;
    const shells = sqlite.prepare("SELECT id FROM agent_events WHERE type = 'shell.exec' ORDER BY seq").all() as { id: string }[];
    expect(shells.map((row) => row.id)).toEqual(['e2', 'e6']);
    const ids = (sqlite.prepare('SELECT id FROM agent_sessions ORDER BY id').all() as { id: string }[]).map((row) => row.id);
    expect(ids).toEqual(['chat', 'fresh', 'kiro-cli', 'kiro-ide']);
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM agent_events WHERE session_id = 'ghost'").get()).toEqual({ n: 0 });
    const surfaces = Object.fromEntries(
      (sqlite.prepare('SELECT id, surface FROM agent_sessions').all() as { id: string; surface: string }[]).map((row) => [row.id, row.surface])
    );
    expect(surfaces).toMatchObject({ 'kiro-ide': 'ide', 'kiro-cli': 'cli', chat: 'unknown' });

    const backups = readdirSync(path.join(dir, 'backup'));
    expect(backups).toHaveLength(1);
    expect(backups[0]).toMatch(/^acc\.db\.before-data-hygiene-/);
    // Windows does not report POSIX permission bits.
    if (process.platform !== 'win32') {
      expect(statSync(path.join(dir, 'backup', backups[0] as string)).mode & 0o777).toBe(0o600);
      expect(statSync(path.join(dir, 'backup')).mode & 0o777).toBe(0o700);
      expect(statSync(file).mode & 0o777).toBe(0o600);
    }
    closeDatabase(reopened);
  });

  it('is idempotent: a second run changes nothing and makes no backup', () => {
    const { dir, file, db } = legacy();
    closeDatabase(db);
    const first = openDatabase(file);
    const count = (): number => (first.$sqlite.prepare('SELECT COUNT(*) AS n FROM agent_events').get() as { n: number }).n;
    const before = count();
    const again = runDataMigrations(first.$sqlite);
    expect(again.applied).toEqual([]);
    expect(count()).toBe(before);
    // Even with the record wiped, clean data has nothing to rewrite, so no new copy appears.
    first.$sqlite.exec('DELETE FROM data_migrations');
    const rerun = runDataMigrations(first.$sqlite);
    expect(rerun.backup).toBeNull();
    expect(rerun.applied.every((item) => Object.keys(item.detail).length === 0)).toBe(true);
    expect(count()).toBe(before);
    expect(readdirSync(path.join(dir, 'backup'))).toHaveLength(1);
    closeDatabase(first);
  });

  it('creates a new home folder as 700 and tightens a loose database and backup folder on open', () => {
    if (process.platform === 'win32') return;
    const { dir } = home();
    const fresh = path.join(dir, 'new-home', 'acc.db');
    closeDatabase(openDatabase(fresh));
    expect(statSync(path.dirname(fresh)).mode & 0o777).toBe(0o700);
    expect(statSync(fresh).mode & 0o777).toBe(0o600);

    const backups = path.join(path.dirname(fresh), 'backup');
    mkdirSync(backups, { mode: 0o755 });
    writeFileSync(path.join(backups, 'old.db'), 'x', { mode: 0o644 });
    chmodSync(fresh, 0o644);
    closeDatabase(openDatabase(fresh));
    expect(statSync(fresh).mode & 0o777).toBe(0o600);
    expect(statSync(backups).mode & 0o777).toBe(0o700);
    expect(statSync(path.join(backups, 'old.db')).mode & 0o777).toBe(0o600);
  });

  it('does not back up a database with nothing to rewrite', () => {
    const { dir, file } = home();
    closeDatabase(openDatabase(file));
    expect(existsSync(path.join(dir, 'backup'))).toBe(false);
  });
});

describe('Cursor ghost sessions', () => {
  function ev(partial: Partial<AgentEvent> & Pick<AgentEvent, 'type' | 'ts'>, repo: string): AgentEvent {
    return { v: 1, target: 'cursor', surface: 'unknown', native: 'x', sessionKey: 'conv-1', root: repo, ...partial } as AgentEvent;
  }

  it('ignores a sessionEnd for a chat that never started and lasted 0 ms, and hides the empty ones left', async () => {
    const { dir, file, repo } = home();
    const db = openDatabase(file);
    db.$sqlite
      .prepare("INSERT INTO workspaces (id, path, delivery, content_mode, updated_at) VALUES ('app', ?, 'local', 'hybrid', '2026-11-01T00:00:00Z')")
      .run(repo);
    const spool = path.join(dir, 'spool');
    mkdirSync(spool);
    const t = NOW - 60_000;
    const lines = [
      ev({ type: 'session.start', ts: t, native: 'sessionStart', sessionKey: 'real' }, repo),
      ev({ type: 'turn.start', ts: t + 500, native: 'beforeSubmitPrompt', sessionKey: 'real' }, repo),
      ev(
        {
          type: 'session.end',
          ts: t + 1142,
          native: 'sessionEnd',
          sessionKey: 'ghost',
          turnKey: 'g',
          end: { reason: 'user_close', status: 'completed', durationMs: 0 },
        },
        repo
      ),
      // Opened and closed in 300 ms with nothing in between: kept as a row, hidden from the list.
      ev({ type: 'session.start', ts: t + 2000, native: 'sessionStart', sessionKey: 'blink' }, repo),
      ev({ type: 'session.end', ts: t + 2300, native: 'sessionEnd', sessionKey: 'blink', end: { reason: 'user_close', durationMs: 300 } }, repo),
      // A long session whose start was lost is kept as a row; with no events it is still not worth listing.
      ev({ type: 'session.end', ts: t + 3000, native: 'sessionEnd', sessionKey: 'long', end: { reason: 'user_close', durationMs: 600_000 } }, repo),
    ];
    writeFileSync(path.join(spool, '20261127-cursor.ndjson'), `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`);
    const result = ingestSpool(db, { spoolDir: spool, machineId: 'm1', now: NOW, autoPrune: false });
    expect(result.ignoredGhosts).toBe(1);
    const all = await listSessions(db, { includeGhosts: true });
    expect(all.map((row) => row.nativeId).sort()).toEqual(['blink', 'long', 'real']);
    const shown = await listSessions(db);
    expect(shown.map((row) => row.nativeId)).toEqual(['real']);
    const real = all.find((row) => row.nativeId === 'real');
    expect(real?.turns).toBe(1);
    closeDatabase(db);
  });

  it('does not count the turn key a sessionEnd carries as a turn', async () => {
    const { dir, file, repo } = home();
    const db = openDatabase(file);
    db.$sqlite
      .prepare("INSERT INTO workspaces (id, path, delivery, content_mode, updated_at) VALUES ('app', ?, 'local', 'hybrid', '2026-11-01T00:00:00Z')")
      .run(repo);
    const spool = path.join(dir, 'spool');
    mkdirSync(spool);
    const t = NOW - 60_000;
    const lines = [
      ev({ type: 'session.start', ts: t, native: 'sessionStart', sessionKey: 'a' }, repo),
      ev(
        { type: 'session.end', ts: t + 5000, native: 'sessionEnd', sessionKey: 'a', turnKey: 'only-on-end', end: { reason: 'user_close', durationMs: 5000 } },
        repo
      ),
    ];
    writeFileSync(path.join(spool, '20261127-cursor.ndjson'), `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`);
    ingestSpool(db, { spoolDir: spool, machineId: 'm1', now: NOW, autoPrune: false });
    const [session] = await listSessions(db, { includeGhosts: true });
    expect(session?.turns).toBe(0);
    closeDatabase(db);
  });
});
