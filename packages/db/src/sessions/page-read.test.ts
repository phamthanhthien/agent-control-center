import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase, type AccDatabase } from '../index.js';
import { liveStamp, readSessionSummary, readSessionsPageCore, sessionsFilters, SESSIONS_PAGE_SIZE, tokenTotal } from './page-read.js';

const NOW = new Date(2026, 10, 30, 12, 0, 0).getTime();
const dirs: string[] = [];

function setup(): AccDatabase {
  const home = mkdtempSync(path.join(tmpdir(), 'acc-page-read-'));
  dirs.push(home);
  return openDatabase(path.join(home, 'acc.db'));
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function insert(db: AccDatabase, id: string, last: Date, extra: { status?: string; repo?: string; tool?: string; tokensInput?: number } = {}) {
  db.$sqlite
    .prepare(
      `INSERT INTO agent_sessions (id, target_id, native_id, inferred, surface, workspace_id, machine_id, member_id, started_at, last_event_at, status, turns, tool_calls, tokens_input)
       VALUES (?, ?, ?, 0, 'cli', ?, 'm1', 'me', ?, ?, ?, 2, 5, ?)`
    )
    .run(id, extra.tool ?? 'kiro', id, extra.repo ?? 'app', last.toISOString(), last.toISOString(), extra.status ?? 'ended', extra.tokensInput ?? null);
}

describe('readSessionsPageCore', () => {
  it('pages 25 rows, clamps the page and counts across pages', async () => {
    const db = setup();
    for (let i = 0; i < 120; i++) insert(db, `s${String(i).padStart(3, '0')}`, new Date(NOW - i * 60_000));
    const first = await readSessionsPageCore(db, {}, NOW);
    expect(first).toMatchObject({ any: 120, total: 120, page: 1, pageSize: SESSIONS_PAGE_SIZE });
    expect(first.rows).toHaveLength(25);
    expect(first.rows[0]?.id).toBe('s000');
    const fifth = await readSessionsPageCore(db, { page: '5' }, NOW);
    expect(fifth.rows).toHaveLength(20);
    expect((await readSessionsPageCore(db, { page: '99' }, NOW)).page).toBe(5);
    expect((await readSessionsPageCore(db, { page: 'x' }, NOW)).page).toBe(1);
    closeDatabase(db);
  });

  it('filters in the database and fills facets and kpis', async () => {
    const db = setup();
    insert(db, 'a', new Date(NOW - 1000), { repo: 'one', tool: 'kiro', status: 'running' });
    insert(db, 'b', new Date(NOW - 2000), { repo: 'two', tool: 'cursor' });
    insert(db, 'c', new Date(NOW - 40 * 86_400_000), { repo: 'two', tool: 'cursor' });
    const page = await readSessionsPageCore(db, { repo: 'two' }, NOW);
    expect(page.rows.map((row) => row.id)).toEqual(['b']);
    expect(page.any).toBe(3);
    expect(page.facets.repos).toEqual(['one', 'two']);
    expect(page.facets.tools).toEqual(['cursor', 'kiro']);
    expect(page.kpis).toMatchObject({ today: 2, running: 1 });
    expect((await readSessionsPageCore(db, { repo: 'two', range: '180' }, NOW)).rows.map((row) => row.id)).toEqual(['b', 'c']);
    closeDatabase(db);
  });

  it('is stable: the same database gives the same page twice', async () => {
    const db = setup();
    insert(db, 'a', new Date(NOW - 1000));
    expect(await readSessionsPageCore(db, {}, NOW)).toEqual(await readSessionsPageCore(db, {}, NOW));
    closeDatabase(db);
  });
});

describe('readSessionSummary', () => {
  it('returns the row, token counts and stamp, or null for an unknown id', async () => {
    const db = setup();
    insert(db, 'a', new Date(NOW - 1000), { tokensInput: 42 });
    const summary = await readSessionSummary(db, 'a', NOW);
    expect(summary?.row).toMatchObject({ id: 'a', tool: 'kiro', repo: 'app', tokens: 42, turns: 2, calls: 5, d: 0 });
    expect(summary?.tokens).toEqual({ input: 42, output: null, cacheRead: null, cacheWrite: null, reasoning: null });
    expect(summary?.stamp).toMatch(/^1-[0-9a-f]{12}$/);
    expect(await readSessionSummary(db, 'missing', NOW)).toBeNull();
    closeDatabase(db);
  });
});

describe('helpers', () => {
  it('normalizes filters and totals tokens', () => {
    expect(sessionsFilters({ range: '5', status: 'bogus', sub: '1' })).toMatchObject({ range: 30, status: '', subagents: true });
    expect(tokenTotal({ input: null, output: null, cacheRead: null, cacheWrite: null, reasoning: 9 })).toBeNull();
    expect(tokenTotal({ input: 1, output: 2, cacheRead: null, cacheWrite: 4, reasoning: 2 })).toBe(7);
    expect(liveStamp([])).toMatch(/^0-/);
  });
});
