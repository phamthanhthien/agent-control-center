import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase, type AccDatabase } from '../index.js';
import { readSessionEventsPage, STREAM_PAGE_LIMIT } from './stream-rows.js';

const dirs: string[] = [];

function setup(): { db: AccDatabase; home: string } {
  const home = mkdtempSync(path.join(tmpdir(), 'acc-stream-rows-'));
  dirs.push(home);
  return { db: openDatabase(path.join(home, 'acc.db')), home };
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function seed(db: AccDatabase, count: number) {
  const insert = db.$sqlite.prepare(`INSERT INTO agent_events (id, session_id, seq, ts, type, native, tool, meta_json) VALUES (?, 's1', ?, ?, ?, 'n', ?, ?)`);
  for (let i = 1; i <= count; i++) {
    const at = new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString();
    if (i % 3 === 1) insert.run(`e${i}`, i, at, 'turn.start', null, JSON.stringify({ turn: `t${i}`, model: 'm' }));
    else insert.run(`e${i}`, i, at, 'tool.call', 'Read', JSON.stringify({ turn: 't1' }));
  }
}

describe('readSessionEventsPage', () => {
  it('returns bounded pages that chain by the last seq', async () => {
    const { db, home } = setup();
    seed(db, 25);
    const first = await readSessionEventsPage(db, home, 's1', 0, 10);
    expect(first.rows.map((row) => row.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(first).toMatchObject({ last: 10, more: true });
    const third = await readSessionEventsPage(db, home, 's1', 20, 10);
    expect(third.rows).toHaveLength(5);
    expect(third).toMatchObject({ last: 25, more: false });
    closeDatabase(db);
  });

  it('shapes turn events and tool rows, and answers an empty page for an unknown session', async () => {
    const { db, home } = setup();
    seed(db, 3);
    const page = await readSessionEventsPage(db, home, 's1', 0);
    expect(page.rows[0]).toMatchObject({ seq: 1, row: null, turn: { type: 'turn.start', key: 't1', model: 'm' } });
    expect(page.rows[1]?.row).toMatchObject({ kind: 'tool', name: 'Read', content: null });
    expect(await readSessionEventsPage(db, home, 'nope', 0)).toEqual({ rows: [], last: 0, more: false });
    closeDatabase(db);
  });

  it('caps the page size', async () => {
    const { db, home } = setup();
    seed(db, 3);
    const page = await readSessionEventsPage(db, home, 's1', 0, 1_000_000);
    expect(page.rows).toHaveLength(3);
    expect(STREAM_PAGE_LIMIT).toBe(1000);
    expect((await readSessionEventsPage(db, home, 's1', 0, 0)).rows).toHaveLength(1);
    closeDatabase(db);
  });
});
