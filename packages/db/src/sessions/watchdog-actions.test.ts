import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase, type AccDatabase } from '../client.js';
import { buildStreamRows } from './stream-rows.js';
import { listSessionEventsAfter } from './sessions.js';
import { evaluateWatchdog, listSessionAlerts } from './watchdog.js';
import {
  CLOSED_BY_NUDGE,
  CLOSED_BY_STOP,
  answeredSince,
  claimNudge,
  claimStop,
  finishNudge,
  getWorkspaceWatchdogActions,
  listActionableAlerts,
  listWorkspaceWatchdogActions,
  recordStop,
  setWorkspaceWatchdogActions,
} from './watchdog-actions.js';

const now = Date.parse('2026-12-19T12:00:00Z');
const minute = 60_000;
const at = (time: number) => new Date(time).toISOString();
let db: AccDatabase;
let home: string;
let seq: number;

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'acc-watchdog-actions-'));
  db = openDatabase(path.join(home, 'acc.db'));
  seq = 0;
});
afterEach(() => {
  try {
    closeDatabase(db);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

function workspace(id: string, mode?: string) {
  db.$sqlite
    .prepare("INSERT INTO workspaces (id, path, delivery, content_mode, updated_at) VALUES (?, ?, 'local', 'off', ?)")
    .run(id, path.join(home, id), at(now));
  if (mode) db.$sqlite.prepare('UPDATE workspaces SET watchdog_actions = ? WHERE id = ?').run(mode, id);
}

function session(id: string, options: { ws?: string; source?: string | null; status?: string; ended?: boolean } = {}) {
  db.$sqlite
    .prepare(
      'INSERT INTO agent_sessions (id, target_id, native_id, workspace_id, machine_id, started_at, last_event_at, status, source, ended_at) ' +
        "VALUES (?, 'kiro', ?, ?, 'm', ?, ?, ?, ?, ?)"
    )
    .run(
      id,
      id,
      options.ws ?? 'app',
      at(now - 30 * minute),
      at(now),
      options.status ?? 'running',
      options.source === undefined ? 'acp' : options.source,
      options.ended ? at(now) : null
    );
}

function alert(id: string, sessionId: string, options: { reason?: string; severity?: string; kind?: string; closed?: boolean } = {}) {
  db.$sqlite
    .prepare(
      'INSERT INTO session_alerts (id, session_id, kind, reason, severity, evidence_json, opened_at, last_seen_at, closed_at, closed_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    )
    .run(
      id,
      sessionId,
      options.kind ?? 'looping',
      options.reason ?? 'loop.same-failure',
      options.severity ?? 'warn',
      JSON.stringify({ count: 3 }),
      at(now - 5 * minute),
      at(now),
      options.closed ? at(now) : null,
      options.closed ? 'auto' : null
    );
}

function event(sessionId: string, type: string, time: number, meta: object = {}) {
  seq += 1;
  db.$sqlite
    .prepare("INSERT INTO agent_events (id, session_id, seq, ts, type, native, meta_json) VALUES (?, ?, ?, ?, ?, 'test', ?)")
    .run('e' + seq, sessionId, seq, at(time), type, JSON.stringify(meta));
}

describe('the per-workspace switch', () => {
  it('defaults to off, round-trips and reports a missing workspace', () => {
    workspace('app');
    workspace('lib');
    expect(getWorkspaceWatchdogActions(db, 'app')).toBe('off');
    expect(setWorkspaceWatchdogActions(db, 'app', 'nudge-then-stop')).toBe(true);
    expect(getWorkspaceWatchdogActions(db, 'app')).toBe('nudge-then-stop');
    expect(getWorkspaceWatchdogActions(db, 'missing')).toBe('off');
    expect(setWorkspaceWatchdogActions(db, 'missing', 'nudge')).toBe(false);
    expect(listWorkspaceWatchdogActions(db)).toEqual([
      { workspaceId: 'app', mode: 'nudge-then-stop' },
      { workspaceId: 'lib', mode: 'off' },
    ]);
  });

  it('refuses a value the column does not allow', () => {
    workspace('app');
    expect(() => db.$sqlite.prepare("UPDATE workspaces SET watchdog_actions = 'kill' WHERE id = 'app'").run()).toThrow();
  });
});

describe('listActionableAlerts', () => {
  it('lists open alerts of hosted, live sessions in workspaces that switched actions on, most severe first', () => {
    workspace('app', 'nudge');
    workspace('quiet');
    session('a');
    session('b');
    session('imported', { source: null });
    session('over', { ended: true });
    session('idle', { status: 'idle' });
    session('ended', { status: 'ended' });
    session('elsewhere', { ws: 'quiet' });
    alert('warn', 'a', { severity: 'warn' });
    alert('crit', 'b', { severity: 'critical', reason: 'loop.guard-block' });
    alert('info', 'idle', { severity: 'info', reason: 'stuck.waiting-approval', kind: 'stuck' });
    alert('closed', 'a', { reason: 'loop.tool-storm', closed: true });
    alert('imported', 'imported');
    alert('over', 'over');
    alert('ended', 'ended');
    alert('quiet', 'elsewhere');
    const found = listActionableAlerts(db);
    expect(found.map((item) => item.id)).toEqual(['crit', 'warn', 'info']);
    expect(found[0]).toMatchObject({ sessionId: 'b', mode: 'nudge', workspaceId: 'app', evidence: { count: 3 }, nudgedAt: null, sessionNudgedAt: null });
  });

  it('returns nothing while every workspace is off', () => {
    workspace('app');
    session('a');
    alert('x', 'a');
    expect(listActionableAlerts(db)).toEqual([]);
  });
});

describe('claimNudge', () => {
  beforeEach(() => {
    workspace('app', 'nudge');
    session('a');
    alert('x', 'a');
    alert('y', 'a', { reason: 'loop.tool-storm' });
  });

  it('gives an alert one nudge, and the row is the proof', () => {
    const first = claimNudge(db, { id: 'x', sessionId: 'a', reason: 'loop.same-failure' }, now);
    expect(first).toBeTruthy();
    expect(claimNudge(db, { id: 'x', sessionId: 'a', reason: 'loop.same-failure' }, now + 1)).toBeNull();
    const rows = db.$sqlite.prepare("SELECT type, tool, ok, meta_json AS meta FROM agent_events WHERE session_id = 'a'").all() as {
      type: string;
      tool: string;
      ok: number | null;
      meta: string;
    }[];
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ type: 'watchdog.action', tool: 'nudge', ok: null });
    expect(JSON.parse(rows[0]?.meta ?? '{}')).toEqual({ action: 'nudge', alertId: 'x', reason: 'loop.same-failure' });
    const listed = listActionableAlerts(db);
    expect(listed.find((item) => item.id === 'x')).toMatchObject({ nudgedAt: at(now), sessionNudgedAt: at(now) });
    expect(listed.find((item) => item.id === 'y')).toMatchObject({ nudgedAt: null, sessionNudgedAt: at(now) });
  });

  it('refuses a session that does not exist', () => {
    expect(claimNudge(db, { id: 'z', sessionId: 'nope', reason: 'loop.same-failure' }, now)).toBeNull();
  });

  it('finishes the row as sent or as failed with a short word', () => {
    const sent = claimNudge(db, { id: 'x', sessionId: 'a', reason: 'loop.same-failure' }, now) as string;
    finishNudge(db, sent);
    const failed = claimNudge(db, { id: 'y', sessionId: 'a', reason: 'loop.tool-storm' }, now + 1) as string;
    finishNudge(db, failed, 'busy');
    const row = (id: string) => db.$sqlite.prepare('SELECT ok, meta_json AS meta FROM agent_events WHERE id = ?').get(id) as { ok: number; meta: string };
    expect(row(sent).ok).toBe(1);
    expect(JSON.parse(row(sent).meta)).not.toHaveProperty('failure');
    expect(row(failed).ok).toBe(0);
    expect(JSON.parse(row(failed).meta)).toMatchObject({ failure: 'busy' });
  });
});

describe('claimStop and recordStop', () => {
  it('closes an open alert once and writes the stop row with its outcome', () => {
    workspace('app', 'nudge-then-stop');
    session('a');
    alert('x', 'a');
    expect(claimStop(db, 'x', now)).toBe(true);
    expect(claimStop(db, 'x', now)).toBe(false);
    recordStop(db, { id: 'x', sessionId: 'a', reason: 'loop.same-failure' }, undefined, now);
    recordStop(db, { id: 'x', sessionId: 'a', reason: 'loop.same-failure' }, 'not-hosted', now + 1);
    expect(listSessionAlerts(db, { sessionId: 'a' })[0]).toMatchObject({ closedBy: CLOSED_BY_STOP, closedAt: at(now) });
    const rows = db.$sqlite.prepare("SELECT tool, ok, meta_json AS meta FROM agent_events WHERE session_id = 'a' ORDER BY seq").all() as {
      tool: string;
      ok: number;
      meta: string;
    }[];
    expect(rows.map((row) => [row.tool, row.ok])).toEqual([
      ['stop', 1],
      ['stop', 0],
    ]);
    expect(JSON.parse(rows[1]?.meta ?? '{}')).toMatchObject({ action: 'stop', failure: 'not-hosted' });
    expect(listActionableAlerts(db)).toEqual([]);
  });
});

describe('answeredSince', () => {
  it('counts only a turn that began after the nudge and has ended', () => {
    session('a');
    const since = at(now);
    // The turn the nudge cancelled began before it and ended after: it is not an answer.
    event('a', 'turn.start', now - minute);
    event('a', 'turn.stop', now + 1000, { reason: 'cancelled' });
    expect(answeredSince(db, 'a', since)).toBe(false);
    event('a', 'turn.start', now + 2000);
    expect(answeredSince(db, 'a', since)).toBe(false);
    event('a', 'turn.stop', now + 3000, { reason: 'end_turn' });
    expect(answeredSince(db, 'a', since)).toBe(true);
  });

  it('counts a turn that ended with an error', () => {
    session('a');
    event('a', 'turn.start', now + 2000);
    event('a', 'turn.error', now + 3000);
    expect(answeredSince(db, 'a', at(now))).toBe(true);
  });
});

describe('closing an alert after its nudge', () => {
  it('credits the nudge in closed_by and leaves other alerts on auto', () => {
    workspace('app', 'nudge');
    session('a', { status: 'running' });
    db.$sqlite.prepare("UPDATE agent_sessions SET last_event_at = ? WHERE id = 'a'").run(at(now));
    // Two open alerts; the session is healthy now, so the next pass closes both.
    alert('nudged', 'a');
    alert('plain', 'a', { reason: 'loop.tool-storm' });
    claimNudge(db, { id: 'nudged', sessionId: 'a', reason: 'loop.same-failure' }, now);
    const result = evaluateWatchdog(db, now + minute, { home });
    expect(result.closed).toBe(2);
    const closed = Object.fromEntries(listSessionAlerts(db).map((row) => [row.id, row.closedBy]));
    expect(closed).toEqual({ nudged: CLOSED_BY_NUDGE, plain: 'auto' });
  });
});

describe('the timeline row', () => {
  it('shows as a watchdog row with the action and the detector, and never any text', async () => {
    workspace('app', 'nudge');
    session('a');
    alert('x', 'a');
    const row = claimNudge(db, { id: 'x', sessionId: 'a', reason: 'loop.same-failure' }, now) as string;
    finishNudge(db, row, 'busy');
    recordStop(db, { id: 'x', sessionId: 'a', reason: 'loop.same-failure' }, undefined, now + 1);
    const rows = await buildStreamRows(db, home, 'a', await listSessionEventsAfter(db, 'a', 0, 50));
    expect(rows.map((item) => item.row)).toMatchObject([
      { kind: 'watchdog', name: 'nudge', detail: 'loop.same-failure', ok: false },
      { kind: 'watchdog', name: 'stop', detail: 'loop.same-failure', ok: true },
    ]);
  });
});
