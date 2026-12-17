import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  closeDatabase,
  countSessions,
  defaultSourcePaths,
  fillNativeSessionMeta,
  listSessions,
  openDatabase,
  readKiroNativeMeta,
  sessionFacets,
  sessionsWatermark,
} from '../index.js';
import type { AccDatabase } from '../index.js';

const NOW = Date.parse('2026-11-30T04:00:00.000Z');
const IDE_ID = 'sess_9865d704-83b3-49e8-af9e-e19e45819bd6';
const CLI_ID = '005fdeac-e649-4fce-a80a-7001b3c65269';

function insert(
  db: AccDatabase,
  row: { id: string; native?: string; target?: string; status: string; started: string; last: string; title?: string | null; model?: string | null }
) {
  db.$sqlite
    .prepare(
      `INSERT INTO agent_sessions (id, target_id, native_id, inferred, surface, workspace_id, machine_id, member_id, model, title, started_at, last_event_at, status, turns, tool_calls)
       VALUES (?, ?, ?, 0, 'ide', 'app', 'm1', 'me', ?, ?, ?, ?, ?, 3, 9)`
    )
    .run(row.id, row.target ?? 'kiro', row.native ?? row.id, row.model ?? null, row.title ?? null, row.started, row.last, row.status);
}

function setup() {
  const home = mkdtempSync(path.join(tmpdir(), 'acc-live-'));
  const db = openDatabase(path.join(home, 'acc.db'));
  const kiro = path.join(home, '.kiro', 'sessions');
  return { home, db, kiro, paths: { ...defaultSourcePaths(home) } };
}

describe('listSessions order and live pin', () => {
  it('orders by last activity, not by start', () => {
    const { db } = setup();
    insert(db, { id: 'old-start', status: 'ended', started: '2026-11-27T07:00:00Z', last: '2026-11-30T03:00:00Z' });
    insert(db, { id: 'new-start', status: 'ended', started: '2026-11-29T07:00:00Z', last: '2026-11-29T08:00:00Z' });
    return listSessions(db).then((rows) => {
      expect(rows.map((r) => r.id)).toEqual(['old-start', 'new-start']);
      closeDatabase(db);
    });
  });

  it('keeps running and idle sessions outside the range and lists them first', async () => {
    const { db } = setup();
    insert(db, { id: 'run-old', status: 'running', started: '2026-05-01T07:00:00Z', last: '2026-05-02T08:00:00Z' });
    insert(db, { id: 'idle-old', status: 'idle', started: '2026-05-01T07:00:00Z', last: '2026-05-03T08:00:00Z' });
    insert(db, { id: 'ended-old', status: 'ended', started: '2026-05-01T07:00:00Z', last: '2026-05-04T08:00:00Z' });
    insert(db, { id: 'ended-new', status: 'ended', started: '2026-11-30T01:00:00Z', last: '2026-11-30T03:30:00Z' });
    const since = new Date(NOW - 7 * 86_400_000);
    expect((await listSessions(db, { since })).map((r) => r.id)).toEqual(['ended-new']);
    expect((await listSessions(db, { since, pinLive: true })).map((r) => r.id)).toEqual(['idle-old', 'run-old', 'ended-new']);
    closeDatabase(db);
  });
});

describe('fillNativeSessionMeta', () => {
  it('copies title and model from a Kiro IDE session.json without replacing existing values', () => {
    const { db, kiro, paths } = setup();
    mkdirSync(path.join(kiro, 'abc123', IDE_ID), { recursive: true });
    writeFileSync(
      path.join(kiro, 'abc123', IDE_ID, 'session.json'),
      JSON.stringify({ id: IDE_ID, title: 'Run Speckit For Seller Cart API Guide', modelId: 'claude-opus-5.5' })
    );
    insert(db, { id: 'a', native: IDE_ID, status: 'running', started: '2026-11-27T07:36:19Z', last: '2026-11-30T03:23:00Z' });
    const before = sessionsWatermark(db);
    const result = fillNativeSessionMeta(db, { paths, now: NOW });
    expect(result).toEqual({ checked: 1, titles: 1, models: 1 });
    expect(db.$sqlite.prepare("SELECT title, model FROM agent_sessions WHERE id = 'a'").get()).toMatchObject({
      title: 'Run Speckit For Seller Cart API Guide',
      model: 'claude-opus-5.5',
    });
    expect(sessionsWatermark(db)).not.toBe(before);

    // A title set in ACC and a model a hook reported stay as they are.
    db.$sqlite.prepare("UPDATE agent_sessions SET title = 'Mine', model = 'hook-model' WHERE id = 'a'").run();
    expect(fillNativeSessionMeta(db, { paths, now: NOW }).checked).toBe(0);
    expect(db.$sqlite.prepare("SELECT title, model FROM agent_sessions WHERE id = 'a'").get()).toMatchObject({ title: 'Mine', model: 'hook-model' });
    closeDatabase(db);
  });

  it('reads a kiro-cli title and the last model of its turns', () => {
    const { db, kiro, paths } = setup();
    mkdirSync(path.join(kiro, 'cli'), { recursive: true });
    writeFileSync(
      path.join(kiro, 'cli', `${CLI_ID}.json`),
      JSON.stringify({
        session_id: CLI_ID,
        title: 'Fix the build',
        session_state: { conversation_metadata: { user_turn_metadatas: [{ model: 'a' }, { model: 'b' }] } },
      })
    );
    insert(db, { id: 'c', native: CLI_ID, status: 'idle', started: '2026-11-30T01:00:00Z', last: '2026-11-30T02:00:00Z' });
    fillNativeSessionMeta(db, { paths, now: NOW });
    expect(db.$sqlite.prepare("SELECT title, model FROM agent_sessions WHERE id = 'c'").get()).toMatchObject({ title: 'Fix the build', model: 'b' });
    closeDatabase(db);
  });

  it('skips old ended sessions, other tools, imports and unsafe ids', () => {
    const { db, kiro, paths } = setup();
    mkdirSync(path.join(kiro, 'abc123', IDE_ID), { recursive: true });
    writeFileSync(path.join(kiro, 'abc123', IDE_ID, 'session.json'), JSON.stringify({ title: 'T' }));
    insert(db, { id: 'old', native: IDE_ID, status: 'ended', started: '2026-10-01T00:00:00Z', last: '2026-10-02T00:00:00Z' });
    insert(db, { id: 'cur', native: IDE_ID, target: 'cursor', status: 'running', started: '2026-11-30T00:00:00Z', last: '2026-11-30T03:00:00Z' });
    expect(fillNativeSessionMeta(db, { paths, now: NOW }).checked).toBe(0);
    expect(readKiroNativeMeta('../../etc/passwd', paths)).toBeNull();
    expect(readKiroNativeMeta('sess_missing', paths)).toBeNull();
    closeDatabase(db);
  });
});

describe('session paging helpers', () => {
  it('counts what listSessions filters, and pages with limit and offset', async () => {
    const { db } = setup();
    for (let i = 0; i < 7; i += 1) {
      const stamp = `2026-11-2${i}T08:00:00Z`;
      insert(db, { id: `s${i}`, target: i % 2 ? 'cursor' : 'kiro', status: 'ended', started: stamp, last: stamp });
    }
    insert(db, { id: 'live-old', status: 'running', started: '2026-01-01T00:00:00Z', last: '2026-01-01T00:00:00Z' });
    db.$sqlite.prepare(`UPDATE agent_sessions SET spec_feature = '005-x' WHERE id IN ('s1', 's2')`).run();
    const since = new Date('2026-11-23T00:00:00Z');

    expect(await countSessions(db, {})).toBe(8);
    expect(await countSessions(db, { targetId: 'cursor' })).toBe(3);
    expect(await countSessions(db, { specFeature: '005-x' })).toBe(2);
    // The old running session stays in range only when live ones are pinned.
    expect(await countSessions(db, { since })).toBe(4);
    expect(await countSessions(db, { since, pinLive: true })).toBe(5);

    const page1 = await listSessions(db, { pinLive: true, limit: 3, offset: 0 });
    const page2 = await listSessions(db, { pinLive: true, limit: 3, offset: 3 });
    expect(page1.map((r) => r.id)).toEqual(['live-old', 's6', 's5']);
    expect(page2.map((r) => r.id)).toEqual(['s4', 's3', 's2']);

    const facets = await sessionFacets(db, {});
    expect(facets.tools).toEqual(['cursor', 'kiro']);
    expect(facets.repos).toEqual(['app']);
    expect(facets.features).toEqual(['005-x']);
    closeDatabase(db);
  });
});

describe('listSessions sort', () => {
  function seed(db: AccDatabase) {
    const put = db.$sqlite.prepare(
      `INSERT INTO agent_sessions (id, target_id, native_id, inferred, surface, workspace_id, machine_id, member_id, started_at, last_event_at, ended_at, status, turns, tool_calls, file_edits, tokens_input, tokens_output)
       VALUES (?, 'kiro', ?, 0, 'ide', 'app', 'm1', 'me', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    // id, started, last, ended, status, turns, calls, files, tokens in, tokens out
    put.run('a', 'a', '2026-11-30T01:00:00Z', '2026-11-30T01:10:00Z', '2026-11-30T01:10:00Z', 'ended', 5, 40, 2, 1000, 500);
    put.run('b', 'b', '2026-11-30T02:00:00Z', '2026-11-30T03:00:00Z', null, 'running', 1, 3, 0, null, null);
    put.run('c', 'c', '2026-11-29T09:00:00Z', '2026-11-29T09:01:00Z', '2026-11-29T09:01:00Z', 'ended', 9, 12, 7, 90_000, 10_000);
  }
  const ids = (rows: { id: string }[]) => rows.map((r) => r.id);

  it('orders by each column both ways and keeps the live pin only without a sort', async () => {
    const { db } = setup();
    seed(db);
    try {
      expect(ids(await listSessions(db, { pinLive: true }))).toEqual(['b', 'a', 'c']);
      expect(ids(await listSessions(db, { pinLive: true, sort: { key: 'started', desc: false } }))).toEqual(['c', 'a', 'b']);
      expect(ids(await listSessions(db, { pinLive: true, sort: { key: 'duration', desc: true } }))).toEqual(['b', 'a', 'c']);
      expect(ids(await listSessions(db, { sort: { key: 'duration', desc: false } }))).toEqual(['c', 'a', 'b']);
      expect(ids(await listSessions(db, { sort: { key: 'turns', desc: true } }))).toEqual(['c', 'a', 'b']);
      expect(ids(await listSessions(db, { sort: { key: 'calls', desc: true } }))).toEqual(['a', 'c', 'b']);
      expect(ids(await listSessions(db, { sort: { key: 'files', desc: false } }))).toEqual(['b', 'a', 'c']);
    } finally {
      closeDatabase(db);
    }
  });

  it('sums the tokens and lists sessions without usage last in both directions', async () => {
    const { db } = setup();
    seed(db);
    try {
      expect(ids(await listSessions(db, { sort: { key: 'tokens', desc: true } }))).toEqual(['c', 'a', 'b']);
      expect(ids(await listSessions(db, { sort: { key: 'tokens', desc: false } }))).toEqual(['a', 'c', 'b']);
    } finally {
      closeDatabase(db);
    }
  });

  it('pages a sorted list without repeating rows', async () => {
    const { db } = setup();
    seed(db);
    try {
      const sort = { key: 'turns', desc: false } as const;
      const first = await listSessions(db, { sort, limit: 2, offset: 0 });
      const second = await listSessions(db, { sort, limit: 2, offset: 2 });
      expect([...ids(first), ...ids(second)]).toEqual(['b', 'a', 'c']);
    } finally {
      closeDatabase(db);
    }
  });
});
