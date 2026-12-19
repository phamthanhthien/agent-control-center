import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeDatabase, listSessionAlerts, openDatabase, type AccDatabase } from '@acc/db';
import type { AcpHost } from './host.js';
import type { AcpManager } from './manager.js';
import { WatchdogActions, managerTargets, nudgeText, type WatchdogActionsOptions, type WatchdogTarget } from './watchdog-actions.js';

const now = Date.parse('2026-12-19T12:00:00Z');
const minute = 60_000;
const at = (time: number) => new Date(time).toISOString();
let db: AccDatabase;
let home: string;
let seq: number;

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'acc-acp-watchdog-'));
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

function workspace(id: string, mode: string) {
  db.$sqlite
    .prepare("INSERT INTO workspaces (id, path, delivery, content_mode, updated_at, watchdog_actions) VALUES (?, ?, 'local', 'off', ?, ?)")
    .run(id, path.join(home, id), at(now), mode);
}

function session(id: string, ws = 'app') {
  db.$sqlite
    .prepare(
      'INSERT INTO agent_sessions (id, target_id, native_id, workspace_id, machine_id, started_at, last_event_at, status, source) ' +
        "VALUES (?, 'kiro', ?, ?, 'm', ?, ?, 'running', 'acp')"
    )
    .run(id, id, ws, at(now - 30 * minute), at(now));
}

function alert(id: string, sessionId: string, options: { reason?: string; severity?: string; count?: number } = {}) {
  db.$sqlite
    .prepare(
      "INSERT INTO session_alerts (id, session_id, kind, reason, severity, evidence_json, opened_at, last_seen_at) VALUES (?, ?, 'looping', ?, ?, ?, ?, ?)"
    )
    .run(
      id,
      sessionId,
      options.reason ?? 'loop.same-failure',
      options.severity ?? 'warn',
      JSON.stringify({ count: options.count ?? 3 }),
      at(now - minute),
      at(now)
    );
}

function turn(sessionId: string, start: number, stop?: number) {
  const add = (type: string, time: number) => {
    seq += 1;
    db.$sqlite
      .prepare("INSERT INTO agent_events (id, session_id, seq, ts, type, native, meta_json) VALUES (?, ?, ?, ?, ?, 'test', '{}')")
      .run('t' + seq, sessionId, 1000 + seq, at(time), type);
  };
  add('turn.start', start);
  if (stop !== undefined) add('turn.stop', stop);
}

interface Fake extends WatchdogTarget {
  sent: { text: string; readOnly: boolean }[];
  stops: string[];
}

function fake(options: { working?: boolean; endsOnCancel?: boolean; reject?: boolean; stopResult?: boolean } = {}): Fake {
  let working = options.working ?? false;
  const target: Fake = {
    sent: [],
    stops: [],
    get working() {
      return working;
    },
    cancel: vi.fn(async () => {
      if (options.endsOnCancel !== false) working = false;
    }),
    send: async (text, readOnly) => {
      if (options.reject) throw new Error('is still working on the last message');
      target.sent.push({ text, readOnly });
    },
    stop: async (reason) => {
      target.stops.push(reason);
      return options.stopResult ?? true;
    },
  };
  return target;
}

function actions(targets: Record<string, WatchdogTarget>, extra: Partial<WatchdogActionsOptions> = {}) {
  return new WatchdogActions({ db, find: (id) => targets[id], now: () => now, settleMs: 30, pollMs: 5, ...extra });
}

const rows = (sessionId: string) =>
  db.$sqlite
    .prepare("SELECT tool, ok, meta_json AS meta FROM agent_events WHERE session_id = ? AND type = 'watchdog.action' ORDER BY seq")
    .all(sessionId) as unknown as { tool: string; ok: number | null; meta: string }[];

describe('nudgeText', () => {
  const base = { severity: 'warn' as const, evidence: { count: 4 } };
  it('words each detector an agent can act on, from counts only', () => {
    expect(nudgeText({ ...base, reason: 'loop.same-failure' })).toContain('failed 4 times in a row');
    expect(nudgeText({ ...base, reason: 'loop.edit-churn' })).toContain('4 times');
    expect(nudgeText({ ...base, reason: 'loop.tool-storm' })).toContain('4 tool calls');
    for (const reason of ['stuck.open-turn', 'loop.guard-block', 'drift.locked-edit', 'drift.outside-scope', 'drift.compaction', 'drift.over-budget']) {
      expect(nudgeText({ ...base, reason }), reason).toMatch(/\S/);
    }
  });

  it('gives no nudge for alerts that wait on a person or a child, for info alerts, or for an unknown detector', () => {
    expect(nudgeText({ ...base, reason: 'stuck.waiting-approval' })).toBeNull();
    expect(nudgeText({ ...base, reason: 'stuck.child-waiting' })).toBeNull();
    expect(nudgeText({ ...base, severity: 'info', reason: 'loop.same-failure' })).toBeNull();
    expect(nudgeText({ ...base, reason: 'nope' })).toBeNull();
  });

  it('ignores evidence that is not a count', () => {
    expect(nudgeText({ severity: 'warn', reason: 'loop.same-failure', evidence: { count: 'rm -rf /' } })).toContain('several times');
    expect(nudgeText({ severity: 'warn', reason: 'loop.tool-storm', evidence: { count: -1 } })).toContain('very many');
  });
});

describe('nudge', () => {
  beforeEach(() => {
    workspace('app', 'nudge');
    session('a');
    alert('x', 'a');
  });

  it('sends one message for an alert and never a second', async () => {
    const target = fake();
    const watch = actions({ a: target });
    const first = watch.tick(now);
    expect(first.acted).toBe(1);
    await first.done;
    expect(target.sent).toHaveLength(1);
    expect(target.sent[0]?.text).toContain('failed 3 times');
    expect(rows('a')).toMatchObject([{ tool: 'nudge', ok: 1 }]);
    expect(JSON.parse(rows('a')[0]?.meta ?? '{}')).toEqual({ action: 'nudge', alertId: 'x', reason: 'loop.same-failure' });
    const again = watch.tick(now + 10 * minute);
    expect(again.acted).toBe(0);
    await again.done;
    expect(target.sent).toHaveLength(1);
    expect(listSessionAlerts(db, { open: true })).toHaveLength(1);
  });

  it('claims before it sends, so a pass that starts while a message is on its way does nothing', async () => {
    const target = fake({ working: true });
    const watch = actions({ a: target });
    const first = watch.tick(now);
    const second = watch.tick(now);
    expect([first.acted, second.acted]).toEqual([1, 0]);
    await Promise.all([first.done, second.done]);
    expect(target.sent).toHaveLength(1);
  });

  it('cancels a turn in progress first, because a message cannot join it', async () => {
    const target = fake({ working: true });
    const tick = actions({ a: target }).tick(now);
    await tick.done;
    expect(target.cancel).toHaveBeenCalledTimes(1);
    expect(target.sent).toHaveLength(1);
    expect(rows('a')[0]?.ok).toBe(1);
  });

  it('gives up with `busy` when the cancelled turn does not end', async () => {
    const target = fake({ working: true, endsOnCancel: false });
    await actions({ a: target }).tick(now).done;
    expect(target.sent).toHaveLength(0);
    expect(rows('a')[0]?.ok).toBe(0);
    expect(JSON.parse(rows('a')[0]?.meta ?? '{}')).toMatchObject({ failure: 'busy' });
  });

  it('records `rejected` when the message is refused, and does not throw', async () => {
    const target = fake({ reject: true });
    await expect(actions({ a: target }).tick(now).done).resolves.toBeUndefined();
    expect(JSON.parse(rows('a')[0]?.meta ?? '{}')).toMatchObject({ failure: 'rejected' });
    expect(rows('a')[0]?.ok).toBe(0);
  });

  it('reports through onError, without throwing, when the outcome cannot be written', async () => {
    const onError = vi.fn();
    const target = fake();
    target.send = async () => {
      db.$sqlite.exec('DROP TABLE agent_events');
    };
    await expect(actions({ a: target }, { onError }).tick(now).done).resolves.toBeUndefined();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(String(onError.mock.calls[0]?.[0])).toMatch(/^watchdog action: /);
  });

  it('leaves a session this process does not host alone, and writes nothing', async () => {
    const tick = actions({}).tick(now);
    expect(tick.acted).toBe(0);
    await tick.done;
    expect(rows('a')).toEqual([]);
  });

  it('does nothing in a workspace whose actions are off', async () => {
    workspace('quiet', 'off');
    session('b', 'quiet');
    alert('y', 'b');
    const target = fake();
    const tick = actions({ b: target }).tick(now);
    expect(tick.acted).toBe(0);
    await tick.done;
    expect(target.sent).toEqual([]);
  });

  it('skips alerts that wait on a person or a child and info alerts', async () => {
    db.$sqlite.exec('DELETE FROM session_alerts');
    alert('w', 'a', { reason: 'stuck.waiting-approval', severity: 'info' });
    alert('c', 'a', { reason: 'stuck.child-waiting' });
    alert('i', 'a', { reason: 'loop.tool-storm', severity: 'info' });
    expect(actions({ a: fake() }).tick(now).acted).toBe(0);
  });

  it('nudges a session once per pass and waits before the next alert of the same session', async () => {
    alert('y', 'a', { reason: 'loop.tool-storm', severity: 'critical', count: 200 });
    const target = fake();
    const watch = actions({ a: target });
    const first = watch.tick(now);
    expect(first.acted).toBe(1);
    await first.done;
    // The critical alert goes first.
    expect(target.sent[0]?.text).toContain('200 tool calls');
    const soon = watch.tick(now + 2 * minute);
    expect(soon.acted).toBe(0);
    const later = watch.tick(now + 5 * minute);
    expect(later.acted).toBe(1);
    await later.done;
    expect(target.sent).toHaveLength(2);
    expect(target.sent[1]?.text).toContain('failed 3 times');
  });

  it('does nothing more once the alert has closed', async () => {
    const watch = actions({ a: fake() });
    await watch.tick(now).done;
    db.$sqlite.prepare("UPDATE session_alerts SET closed_at = ?, closed_by = 'auto' WHERE id = 'x'").run(at(now));
    expect(watch.tick(now + 10 * minute).acted).toBe(0);
  });
});

describe('stop', () => {
  beforeEach(() => {
    workspace('app', 'nudge-then-stop');
    session('a');
    alert('x', 'a');
  });

  it('stops a session whose nudge got no finished turn in five minutes, and closes the alert', async () => {
    const target = fake();
    const watch = actions({ a: target });
    await watch.tick(now).done;
    // The nudge's own turn began and is still open; the cancelled turn before it ended after the nudge and does not count.
    turn('a', now - 10 * minute, now + 1000);
    turn('a', now + 2000);
    const early = watch.tick(now + 4 * minute);
    expect(early.acted).toBe(0);
    const due = watch.tick(now + 5 * minute);
    expect(due.acted).toBe(1);
    await due.done;
    expect(target.stops).toEqual(['watchdog']);
    expect(listSessionAlerts(db, { sessionId: 'a' })[0]).toMatchObject({ closedBy: 'action:stop' });
    expect(rows('a').map((row) => [row.tool, row.ok])).toEqual([
      ['nudge', 1],
      ['stop', 1],
    ]);
    expect(watch.tick(now + 20 * minute).acted).toBe(0);
    expect(target.stops).toHaveLength(1);
  });

  it('does not stop a session that answered the nudge with a finished turn', async () => {
    const target = fake();
    const watch = actions({ a: target });
    await watch.tick(now).done;
    turn('a', now + 2000, now + 3000);
    expect(watch.tick(now + 6 * minute).acted).toBe(0);
    expect(target.stops).toEqual([]);
  });

  it('stops a session whose nudge never began a turn', async () => {
    const target = fake({ reject: true });
    const watch = actions({ a: target });
    await watch.tick(now).done;
    const due = watch.tick(now + 5 * minute);
    await due.done;
    expect(target.stops).toEqual(['watchdog']);
  });

  it('writes `not-hosted` when the stop finds no session', async () => {
    const target = fake({ stopResult: false });
    const watch = actions({ a: target });
    await watch.tick(now).done;
    await watch.tick(now + 5 * minute).done;
    expect(JSON.parse(rows('a')[1]?.meta ?? '{}')).toMatchObject({ action: 'stop', failure: 'not-hosted' });
    expect(rows('a')[1]?.ok).toBe(0);
  });

  it('never stops with only `nudge` switched on', async () => {
    db.$sqlite.prepare("UPDATE workspaces SET watchdog_actions = 'nudge'").run();
    const target = fake();
    const watch = actions({ a: target });
    await watch.tick(now).done;
    expect(watch.tick(now + 30 * minute).acted).toBe(0);
    expect(target.stops).toEqual([]);
  });

  it('does not stop a session that is no longer hosted when the time comes', async () => {
    const watch = actions({ a: fake() });
    await watch.tick(now).done;
    const gone = new WatchdogActions({ db, find: () => undefined, now: () => now });
    expect(gone.tick(now + 10 * minute).acted).toBe(0);
    expect(listSessionAlerts(db, { open: true })).toHaveLength(1);
  });
});

describe('managerTargets', () => {
  function manager(host: Partial<AcpHost> | undefined, send = vi.fn(async () => ({}))) {
    const stop = vi.fn(async () => true);
    const fakeManager = {
      get: () => host as AcpHost | undefined,
      conversation: () => (host ? { send } : undefined),
      stop,
    } as unknown as AcpManager;
    return { find: managerTargets(fakeManager), send, stop };
  }

  it('finds nothing for a session this process does not run or one that is over', () => {
    expect(manager(undefined).find('a')).toBeUndefined();
    expect(manager({ status: 'stopped' }).find('a')).toBeUndefined();
    expect(manager({ status: 'error' }).find('a')).toBeUndefined();
  });

  it('sends as a write turn, except in a read-only session that cannot run commands', async () => {
    const writer = manager({ status: 'idle', readonlySession: false, verifiesCommands: false });
    await writer.find('a')?.send('hi', false);
    expect(writer.send).toHaveBeenCalledWith({ text: 'hi', readOnly: false });
    const readonly = manager({ status: 'idle', readonlySession: true, verifiesCommands: false });
    await readonly.find('a')?.send('hi', false);
    expect(readonly.send).toHaveBeenCalledWith({ text: 'hi', readOnly: true });
    const verifier = manager({ status: 'idle', readonlySession: true, verifiesCommands: true });
    await verifier.find('a')?.send('hi', false);
    expect(verifier.send).toHaveBeenCalledWith({ text: 'hi', readOnly: false });
  });

  it('reads `working` live, cancels the host and stops through the manager with the given reason', async () => {
    const host = { status: 'running', working: true, cancel: vi.fn(async () => undefined) } as unknown as AcpHost;
    const made = manager(host);
    const target = made.find('a');
    expect(target?.working).toBe(true);
    (host as { working: boolean }).working = false;
    expect(target?.working).toBe(false);
    await target?.cancel();
    expect(host.cancel).toHaveBeenCalled();
    await expect(target?.stop('watchdog')).resolves.toBe(true);
    expect(made.stop).toHaveBeenCalledWith('a', 'watchdog');
  });
});
