import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_WATCHDOG_SETTINGS, type AgentEvent } from '@acc/core';
import { closeDatabase, openDatabase, type AccDatabase } from '../client.js';
import { createAcpPermission, decideAcpPermission } from './acp.js';
import { ingestSpool } from './ingest.js';
import { evaluateWatchdog, finishChildWait, listSessionAlerts, recordChildWait } from './watchdog.js';

const now = Date.parse('2026-12-18T12:00:00Z');
const minute = 60_000;
const at = (time: number) => new Date(time).toISOString();
let db: AccDatabase;
let home: string;
let seq: number;

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'acc-watchdog-'));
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

function workspace(id: string, teamId?: string) {
  db.$sqlite
    .prepare("INSERT INTO workspaces (id, path, delivery, content_mode, updated_at, team_id) VALUES (?, ?, 'local', 'off', ?, ?)")
    .run(id, home, at(now), teamId ?? null);
}

function session(id = 's', options: { last?: number; parent?: string; worktree?: string; ws?: string; status?: string } = {}) {
  db.$sqlite
    .prepare(
      'INSERT INTO agent_sessions (id, target_id, native_id, workspace_id, machine_id, started_at, last_event_at, status, source, parent_session_id, worktree_path, origin_path) ' +
        "VALUES (?, 'cursor', ?, ?, 'm', ?, ?, ?, 'acp', ?, ?, ?)"
    )
    .run(
      id,
      id,
      options.ws ?? 'app',
      at(now - 30 * minute),
      at(options.last ?? now),
      options.status ?? 'running',
      options.parent ?? null,
      options.worktree ?? null,
      options.worktree ?? home
    );
}

function event(type: string, options: { session?: string; at?: number; tool?: string; file?: string; ok?: number; meta?: object } = {}) {
  const id = 'event-' + ++seq;
  db.$sqlite
    .prepare("INSERT INTO agent_events (id, session_id, seq, ts, type, native, tool, path, ok, meta_json) VALUES (?, ?, ?, ?, ?, 'test', ?, ?, ?, ?)")
    .run(
      id,
      options.session ?? 's',
      seq,
      at(options.at ?? now),
      type,
      options.tool ?? null,
      options.file ?? null,
      options.ok ?? null,
      JSON.stringify(options.meta ?? {})
    );
  return id;
}

const evaluate = (time = now) => evaluateWatchdog(db, time, { home });
const reasons = () =>
  listSessionAlerts(db, { open: true })
    .map((alert) => alert.reason)
    .sort();
const sig = '0123456789abcdef';

describe('watchdog detectors', () => {
  it('opens on a quiet open turn only, keeps the same alert and closes it on a stop', () => {
    session('s', { last: now - 10 * minute });
    session('busy', { last: now - 9 * minute });
    session('ended', { last: now - 30 * minute, status: 'ended' });
    const id = event('turn.start', { at: now - 20 * minute });
    event('turn.start', { session: 'busy' });
    event('turn.start', { session: 'ended' });
    expect(evaluate()).toEqual({ opened: 1, closed: 0, updated: 0 });
    expect(evaluate(now + 1).opened).toBe(0);
    expect(listSessionAlerts(db)).toMatchObject([{ sessionId: 's', reason: 'stuck.open-turn', lastSeenAt: at(now + 1), evidence: { eventIds: [id] } }]);
    event('turn.stop');
    expect(evaluate(now + 2).closed).toBe(1);
    expect(listSessionAlerts(db)[0]).toMatchObject({ closedAt: at(now + 2), closedBy: 'auto' });
    expect(reasons()).toEqual([]);
  });

  it('detects an overdue permission and only parents that are still waiting on a stuck child', () => {
    session('root');
    session('s', { parent: 'root' });
    session('child', { parent: 's' });
    session('other');
    const old = createAcpPermission(db, { sessionId: 'child', toolCallId: 't1', title: 'private command', options: [], now: now - 15 * minute });
    createAcpPermission(db, { sessionId: 'other', toolCallId: 't2', title: 'fresh', options: [], now: now - 14 * minute });
    expect(recordChildWait(db, 'other', 'child', now + 100, now)).toBeNull();
    const rootWait = recordChildWait(db, 'root', 's', now + 100, now)!;
    const childWait = recordChildWait(db, 's', 'child', now + 100, now)!;
    evaluate();
    expect(listSessionAlerts(db, { open: true })).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ sessionId: 'child', reason: 'stuck.waiting-approval', severity: 'info', evidence: { count: 1, permissionIds: [old] } }),
        expect.objectContaining({ sessionId: 's', reason: 'stuck.child-waiting', evidence: { eventIds: [childWait], childId: 'child' } }),
        expect.objectContaining({ sessionId: 'root', reason: 'stuck.child-waiting', evidence: { eventIds: [rootWait], childId: 's' } }),
      ])
    );
    expect(listSessionAlerts(db, { open: true })).toHaveLength(3);
    finishChildWait(db, rootWait);
    expect(evaluate(now + 1).closed).toBe(1);
    expect(evaluate(now + 101).closed).toBe(1);
    decideAcpPermission(db, old, 'allow_once', 'test', now + 102);
    expect(evaluate(now + 102).closed).toBe(1);
  });

  it('requires consecutive failures of the same tool and signature inside the window', () => {
    session();
    event('turn.start');
    const fail = (tool = 'bash', signature = sig, time = now) => event('tool.failed', { tool, at: time, meta: { sig: signature } });
    fail('bash', sig, now - 11 * minute);
    fail();
    fail('other');
    fail('bash', 'fedcba9876543210');
    fail();
    event('tool.call', { tool: 'bash', ok: 1 });
    const ids = [fail(), fail()];
    expect(evaluate().opened).toBe(0);
    ids.push(fail());
    expect(evaluate(now + 1).opened).toBe(1);
    expect(listSessionAlerts(db)[0]?.evidence).toEqual({ eventIds: ids, count: 3, sig });
    expect(evaluate(now + 10 * minute + 1).closed).toBe(1);
  });

  it('flags guard blocks, churn and a tool storm and keeps hashes instead of paths', () => {
    session();
    event('turn.start');
    for (let i = 0; i < 6; i++) {
      event('file.edit', { file: 'private-file.txt', meta: { added: 10, removed: i < 5 ? 10 : 4 } });
      event('file.edit', { file: 'growing-file.txt', meta: { added: 10, removed: 0 } });
    }
    for (let i = 0; i < 150; i++) event('tool.call');
    expect(evaluate().opened).toBe(1);
    expect(reasons()).toEqual(['loop.edit-churn']);
    event('tool.call');
    event('guard.block', { tool: 'private tool', meta: { callHash: sig, failures: 3 } });
    expect(evaluate(now + 1).opened).toBe(2);
    expect(reasons()).toEqual(['loop.edit-churn', 'loop.guard-block', 'loop.tool-storm']);
    const alerts = listSessionAlerts(db);
    expect(alerts.find((alert) => alert.reason === 'loop.guard-block')).toMatchObject({ severity: 'critical', evidence: { callHash: sig, failures: 3 } });
    expect(JSON.stringify(alerts)).not.toMatch(/private|growing-file/);
    event('turn.stop');
    expect(evaluate(now + 2).closed).toBe(2);
    event('turn.start');
    expect(evaluate(now + 3).closed).toBe(1);
  });

  it('checks locked edits, read-only roles, traversal, symlinks and scope snapshots', () => {
    const worktree = path.join(home, 'worktree');
    const outside = path.join(home, 'other');
    mkdirSync(worktree);
    mkdirSync(outside);
    symlinkSync(outside, path.join(worktree, 'redirect'), 'junction');
    session('parent');
    session('s', { parent: 'parent', worktree });
    event('turn.start');
    event('file.edit', { file: 'inside.txt' });
    event('file.edit', { file: '../outside.txt', ok: 0 });
    expect(evaluate().opened).toBe(0);
    const link = event('file.edit', { file: 'redirect/secret.txt' });
    const traversal = event('file.edit', { file: '../secret.txt' });
    event('policy.locked_edit', { file: 'secret.txt' });
    expect(evaluate(now + 1).opened).toBe(2);
    expect(listSessionAlerts(db).find((alert) => alert.reason === 'drift.outside-scope')?.evidence).toEqual({
      eventIds: [link, traversal],
      pathCount: 2,
      pathHashes: [expect.stringMatching(/^[a-f0-9]{16}$/), expect.stringMatching(/^[a-f0-9]{16}$/)],
    });
    event('turn.start');
    const scopeId = event('scope.dirty', { meta: { pathCount: 1, pathHashes: [sig, 'secret.txt'] } });
    event('turn.stop');
    expect(evaluate(now + 2)).toMatchObject({ closed: 1, updated: 1 });
    expect(listSessionAlerts(db, { open: true })[0]).toMatchObject({
      reason: 'drift.outside-scope',
      evidence: { eventIds: [scopeId], pathCount: 1, pathHashes: [sig] },
    });

    session('readonly', { parent: 'parent' });
    db.$sqlite
      .prepare(
        "INSERT INTO session_requests (id, kind, parent_session_id, target_session_id, payload_json, status, requested_at) VALUES ('request', 'start', 'parent', 'readonly', ?, 'done', ?)"
      )
      .run(JSON.stringify({ readonly: true }), at(now));
    event('file.edit', { session: 'readonly', file: 'inside.txt' });
    expect(evaluate(now + 3).opened).toBe(1);
    expect(listSessionAlerts(db, { open: true }).find((alert) => alert.sessionId === 'readonly')?.reason).toBe('drift.outside-scope');
  });

  it('applies team thresholds and caps to its workspace and filters alert history', () => {
    mkdirSync(path.join(home, 'teams'));
    writeFileSync(path.join(home, 'teams', 'qa.yaml'), 'schemaVersion: 1\nid: qa\nwatchdog: { stuckMinutes: 2, maxCost: 1, maxTokens: 100 }\n');
    workspace('qa', 'qa');
    workspace('app');
    session('s', { ws: 'qa', last: now - 3 * minute });
    session('base', { last: now - 3 * minute });
    event('turn.start');
    event('turn.start', { session: 'base' });
    db.$sqlite.exec('UPDATE agent_sessions SET cost_amount = 1, tokens_input = 50, tokens_output = 50, context_peak_pct = 89');
    event('context.compact');
    expect(evaluate().opened).toBe(1);
    db.$sqlite.exec("UPDATE agent_sessions SET cost_amount = 1.5, tokens_input = 51, context_peak_pct = 90 WHERE id = 's'");
    event('context.compact', { session: 'base' });
    event('context.compact', { session: 'base' });
    evaluate(now + 1);
    expect(
      listSessionAlerts(db, { workspaceId: 'qa' })
        .map((row) => row.reason)
        .sort()
    ).toEqual(['drift.compaction', 'drift.over-budget', 'stuck.open-turn']);
    expect(listSessionAlerts(db, { workspaceId: 'app' })).toMatchObject([{ reason: 'drift.compaction', evidence: { count: 2 } }]);
  });

  it('bounds reads to 500 events and handles 30 quiet or normally working sessions', () => {
    for (let i = 0; i < 30; i++) {
      const id = 'normal-' + i;
      session(id, { last: now - 20 * minute, status: i % 2 ? 'idle' : 'running' });
      event('turn.start', { session: id });
      event('tool.call', { session: id });
      event('file.edit', { session: id, file: 'src/app.ts' });
      event('turn.stop', { session: id });
    }
    session();
    event('scope.dirty', { meta: { pathCount: 1, pathHashes: [sig] } });
    for (let i = 0; i < 500; i++) event('agent.reply');
    expect(evaluateWatchdog(db, now, { settings: DEFAULT_WATCHDOG_SETTINGS }).opened).toBe(0);
  });

  it('ingests guard blocks, failure hashes and scope events without copying private fields into evidence', () => {
    workspace('app');
    const spoolDir = path.join(home, 'spool');
    mkdirSync(spoolDir);
    const common = { v: 1, target: 'cursor', native: 'hook', surface: 'ide', root: home, sessionKey: 'hooked', ts: now } as const;
    const rows: AgentEvent[] = [
      { ...common, type: 'tool.failed', tool: { name: 'test', category: 'shell', sig } },
      { ...common, type: 'guard.block', guard: { callHash: sig, failures: 3 } },
      { ...common, type: 'scope.dirty', scope: { pathCount: 1, pathHashes: [sig, 'private file'] } },
    ];
    writeFileSync(path.join(spoolDir, 'test.ndjson'), rows.map((row) => JSON.stringify(row)).join('\n') + '\n');
    expect(ingestSpool(db, { spoolDir, machineId: 'm', now, autoPrune: false }).events).toBe(3);
    expect(db.$sqlite.prepare("SELECT json_extract(meta_json, '$.sig') AS sig FROM agent_events WHERE type = 'tool.failed'").get()).toMatchObject({ sig });
    expect(evaluate().opened).toBe(2);
    expect(reasons()).toEqual(['drift.outside-scope', 'loop.guard-block']);
    expect(JSON.stringify(listSessionAlerts(db))).not.toContain('private file');
  });
});
