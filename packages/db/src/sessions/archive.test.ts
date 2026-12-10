import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { AcpRecorder, archiveSessions, autoArchiveEnded, closeDatabase, deleteSessions, descendantsOf, openDatabase, unarchiveSessions } from '../index.js';

const NOW = Date.parse('2026-12-01T05:00:00.000Z');
const DAY = 86_400_000;

function setup() {
  const home = mkdtempSync(path.join(tmpdir(), 'acc-archive-'));
  return { home, db: openDatabase(path.join(home, 'acc.db')) };
}

function session(db: ReturnType<typeof openDatabase>, home: string, id: string, at = NOW) {
  const rec = AcpRecorder.start(db, home, { workspaceId: 'app', machineId: 'm1', target: 'kiro', nativeId: `native-${id}`, cwd: '/work/app', now: at });
  rec.prompt('hello', at + 1000);
  rec.reply('hi', at + 2000);
  rec.stop('end_turn', at + 3000);
  return rec;
}

const count = (db: ReturnType<typeof openDatabase>, table: string, id: string) =>
  (db.$sqlite.prepare(`SELECT count(*) AS n FROM ${table} WHERE session_id = ?`).get(id) as { n: number }).n;

describe('archive', () => {
  it('hides a session by setting archived_at, and unarchive clears it', () => {
    const { home, db } = setup();
    const rec = session(db, home, 'a');
    rec.end('user', NOW + 4000);
    expect(archiveSessions(db, [rec.id], NOW + 5000)).toBe(1);
    expect(db.$sqlite.prepare('SELECT archived_at AS at FROM agent_sessions WHERE id = ?').get(rec.id)).toEqual({ at: new Date(NOW + 5000).toISOString() });
    // Archiving again changes nothing.
    expect(archiveSessions(db, [rec.id], NOW + 6000)).toBe(0);
    expect(unarchiveSessions(db, [rec.id])).toBe(1);
    expect(db.$sqlite.prepare('SELECT archived_at AS at FROM agent_sessions WHERE id = ?').get(rec.id)).toEqual({ at: null });
    closeDatabase(db);
  });

  it('auto-archives only ended sessions older than the window', () => {
    const { home, db } = setup();
    const old = session(db, home, 'old', NOW - 10 * DAY);
    old.end('user', NOW - 10 * DAY + 4000);
    const fresh = session(db, home, 'fresh', NOW - DAY);
    fresh.end('user', NOW - DAY + 4000);
    const running = session(db, home, 'running', NOW - 20 * DAY);
    running.prompt('again', NOW - 20 * DAY + 5000);
    expect(autoArchiveEnded(db, 7, NOW)).toBe(1);
    const archived = (db.$sqlite.prepare('SELECT id FROM agent_sessions WHERE archived_at IS NOT NULL').all() as { id: string }[]).map((r) => r.id);
    expect(archived).toEqual([old.id]);
    expect(autoArchiveEnded(db, 0, NOW)).toBe(0);
    closeDatabase(db);
  });
});

describe('delete', () => {
  it('removes the session, its events, content folder and usage, and keeps the others', () => {
    const { home, db } = setup();
    const a = session(db, home, 'a');
    const b = session(db, home, 'b');
    db.$sqlite
      .prepare(
        "INSERT INTO session_usage (session_id, agent_id, model, turn_seq, input_tokens, output_tokens, cached_tokens, ts, source) VALUES (?, 'kiro', 'm', 1, 10, 5, 0, ?, 'acp')"
      )
      .run(a.id, new Date(NOW).toISOString());
    a.end('user', NOW + 4000);
    b.end('user', NOW + 4000);
    const folder = path.join(home, 'content', '2026-12', a.id);
    mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(folder, 'x'), 'x');
    const result = deleteSessions(db, home, [a.id]);
    expect(result).toEqual({ deleted: [a.id], refused: [] });
    for (const table of ['agent_events', 'agent_content', 'session_usage', 'session_participants']) expect(count(db, table, a.id)).toBe(0);
    expect(count(db, 'agent_events', b.id)).toBeGreaterThan(0);
    expect(existsSync(folder)).toBe(false);
    closeDatabase(db);
  });

  it('refuses a live session and one whose worktree is still active', () => {
    const { home, db } = setup();
    const live = session(db, home, 'live');
    const wt = session(db, home, 'wt');
    wt.end('user', NOW + 4000);
    db.$sqlite.prepare("UPDATE agent_sessions SET worktree_state = 'active' WHERE id = ?").run(wt.id);
    const result = deleteSessions(db, home, [live.id, wt.id, 'nope']);
    expect(result.deleted).toEqual([]);
    expect(result.refused).toEqual([
      { id: live.id, reason: 'live' },
      { id: wt.id, reason: 'worktree' },
      { id: 'nope', reason: 'unknown' },
    ]);
    closeDatabase(db);
  });

  it('detaches the children of a deleted parent, or deletes them with it', () => {
    const { home, db } = setup();
    const parent = session(db, home, 'p');
    const child = session(db, home, 'c');
    parent.end('user', NOW + 4000);
    child.end('user', NOW + 4000);
    db.$sqlite.prepare("UPDATE agent_sessions SET parent_session_id = ?, kind = 'child', depth = 1 WHERE id = ?").run(parent.id, child.id);
    expect(descendantsOf(db, [parent.id])).toEqual([child.id]);
    deleteSessions(db, home, [parent.id]);
    expect(db.$sqlite.prepare('SELECT kind, depth, parent_session_id AS p FROM agent_sessions WHERE id = ?').get(child.id)).toEqual({
      kind: 'main',
      depth: 0,
      p: null,
    });
    // With children: both go.
    const p2 = session(db, home, 'p2');
    const c2 = session(db, home, 'c2');
    p2.end('user', NOW + 4000);
    c2.end('user', NOW + 4000);
    db.$sqlite.prepare("UPDATE agent_sessions SET parent_session_id = ?, kind = 'child', depth = 1 WHERE id = ?").run(p2.id, c2.id);
    expect(deleteSessions(db, home, [p2.id], { withChildren: true }).deleted.sort()).toEqual([p2.id, c2.id].sort());
    closeDatabase(db);
  });
});
