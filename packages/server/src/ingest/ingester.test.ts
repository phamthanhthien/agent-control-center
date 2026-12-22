import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, ingestSpool, listSessionEvents, listSessions, openDatabase, type AccDatabase, type IngestResult } from '@acc/db';
import { createIngester, type IngestCommitEvent, type IngestScheduler } from './ingester.js';

const NOW = Date.parse('2026-11-25T10:00:00.000Z');

class FakeScheduler implements IngestScheduler {
  callback: (() => void) | undefined;
  ms = 0;
  cleared = 0;
  setInterval(callback: () => void, ms: number) {
    this.callback = callback;
    this.ms = ms;
    return 'handle';
  }
  clearInterval() {
    this.cleared += 1;
    this.callback = undefined;
  }
  tick() {
    this.callback?.();
  }
}

const emptyResult = (over: Partial<IngestResult> = {}): IngestResult => ({
  files: 0,
  events: 0,
  sessions: 0,
  duplicates: 0,
  malformed: 0,
  droppedUnregistered: 0,
  ignoredGhosts: 0,
  spoolOverflow: false,
  matchedMcpCalls: 0,
  pruned: null,
  ...over,
});

describe('ingester with a fake ingest', () => {
  it('runs a first pass on start, reconciles on the timer and stops cleanly', () => {
    const scheduler = new FakeScheduler();
    let calls = 0;
    const ingester = createIngester({
      ingest: () => ((calls += 1), emptyResult()),
      scheduler,
      intervalMs: 5000,
      now: () => new Date(NOW),
    });
    ingester.start();
    ingester.start();
    expect(calls).toBe(1);
    expect(scheduler.ms).toBe(5000);
    scheduler.tick();
    scheduler.tick();
    expect(calls).toBe(3);
    expect(ingester.status()).toMatchObject({ running: true, passes: 3, lastRunAt: new Date(NOW).toISOString() });
    ingester.stop();
    expect(scheduler.cleared).toBe(1);
    expect(ingester.status().running).toBe(false);
  });

  it('evaluates the watchdog after ingest and publishes an alert even on a quiet pass', () => {
    const order: string[] = [];
    const ingester = createIngester({
      ingest: () => {
        order.push('committed');
        return emptyResult();
      },
      afterPass: (now) => {
        expect(now).toBe(NOW);
        order.push('alert written');
        return true;
      },
      now: () => new Date(NOW),
    });
    ingester.subscribe(() => order.push('live notification'));
    ingester.ingestOnce();
    expect(order).toEqual(['committed', 'alert written', 'live notification']);
  });

  it('publishes a commit event only when a pass consumed something', () => {
    const results = [emptyResult(), emptyResult({ files: 1, events: 2 })];
    const ingester = createIngester({ ingest: () => results.shift()!, now: () => new Date(NOW) });
    const seen: IngestCommitEvent[] = [];
    const off = ingester.subscribe((event) => seen.push(event));
    ingester.ingestOnce();
    expect(seen).toHaveLength(0);
    ingester.ingestOnce();
    expect(seen).toEqual([expect.objectContaining({ type: 'ingest.commit', at: new Date(NOW).toISOString() })]);
    off();
  });

  it('records a failed pass, keeps going and isolates a throwing subscriber', () => {
    let fail = true;
    const errors: string[] = [];
    const ingester = createIngester({
      ingest: () => {
        if (fail) throw new Error('database is locked');
        return emptyResult({ files: 1, events: 1 });
      },
      onError: (message) => errors.push(message),
    });
    const good: IngestCommitEvent[] = [];
    ingester.subscribe(() => {
      throw new Error('bad subscriber');
    });
    ingester.subscribe((event) => good.push(event));
    expect(ingester.ingestOnce()).toBeNull();
    expect(ingester.status()).toMatchObject({ failures: 1, passes: 0, lastError: 'database is locked' });
    expect(errors).toEqual(['database is locked']);
    fail = false;
    expect(ingester.ingestOnce()).not.toBeNull();
    expect(good).toHaveLength(1);
    expect(ingester.status()).toMatchObject({ failures: 1, passes: 1, lastError: null });
  });

  it('skips a pass requested while another is running', () => {
    let nested: IngestResult | null | undefined;
    const ingester = createIngester({
      ingest: () => {
        nested = ingester.ingestOnce();
        return emptyResult();
      },
    });
    ingester.ingestOnce();
    expect(nested).toBeNull();
    expect(ingester.status().passes).toBe(1);
  });
});

describe('ingester over the real spool ingest', () => {
  let home: string;
  let repo: string;
  let spool: string;
  let db: AccDatabase;

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-ingester-'));
    repo = path.join(home, 'repo');
    fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.git', 'HEAD'), 'ref: refs/heads/main\n');
    spool = path.join(home, 'spool');
    fs.mkdirSync(spool, { recursive: true });
    db = openDatabase(path.join(home, 'acc.db'));
    db.$sqlite
      .prepare(
        "INSERT INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES ('app', ?, NULL, 'local', 'hybrid', '2026-11-01T00:00:00Z')"
      )
      .run(repo);
  });
  afterEach(() => {
    closeDatabase(db);
    fs.rmSync(home, { recursive: true, force: true });
  });

  const line = (type: string, ts: number, extra: Record<string, unknown> = {}) =>
    JSON.stringify({ v: 1, target: 'cursor', surface: 'unknown', native: 'x', sessionKey: 'conv-1', root: repo, type, ts, ...extra });
  const start = NOW - 5 * 60_000;
  const toolCall = (n: number) =>
    line('tool.call', start + n * 1000, { native: 'postToolUse', tool: { name: 'Read', category: 'read', useId: `u${n}`, ok: true } });
  const makeIngester = (scheduler = new FakeScheduler()) =>
    createIngester({
      ingest: () => ingestSpool(db, { spoolDir: spool, machineId: 'm1', now: NOW, autoPrune: false }),
      scheduler,
      now: () => new Date(NOW),
    });
  const eventCount = async () => {
    const [session] = await listSessions(db);
    return session ? (await listSessionEvents(db, session.id)).length : 0;
  };

  it('consumes a spool file, deletes it and publishes after the commit', async () => {
    fs.writeFileSync(path.join(spool, 'a.ndjson'), `${line('session.start', start, { native: 'sessionStart' })}\n${toolCall(1)}\n`);
    const ingester = makeIngester();
    const seen: IngestCommitEvent[] = [];
    ingester.subscribe(async (event) => {
      // The data is already readable when the event arrives.
      seen.push(event);
    });
    ingester.ingestOnce();
    expect(seen).toHaveLength(1);
    expect(seen[0]!.result).toMatchObject({ files: 1, events: 2 });
    expect(fs.readdirSync(spool)).toEqual([]);
    expect(await eventCount()).toBe(2);
  });

  it('does not duplicate events when a file is replayed', async () => {
    const content = `${line('session.start', start, { native: 'sessionStart' })}\n${toolCall(1)}\n`;
    fs.writeFileSync(path.join(spool, 'a.ndjson'), content);
    const ingester = makeIngester();
    ingester.ingestOnce();
    fs.writeFileSync(path.join(spool, 'a-replay.ndjson'), content);
    const replay = ingester.ingestOnce();
    expect(replay).toMatchObject({ files: 1, events: 0, duplicates: 2 });
    expect(await eventCount()).toBe(2);
    expect(ingester.status()).toMatchObject({ events: 2, duplicates: 2 });
  });

  it('keeps ingesting after the spool file is rotated to a new name', async () => {
    const ingester = makeIngester();
    fs.writeFileSync(path.join(spool, '20261125-a.ndjson'), `${line('session.start', start, { native: 'sessionStart' })}\n${toolCall(1)}\n`);
    ingester.ingestOnce();
    fs.writeFileSync(path.join(spool, '20261126-a.ndjson'), `${toolCall(2)}\n${toolCall(3)}\n`);
    expect(ingester.ingestOnce()).toMatchObject({ files: 1, events: 2 });
    expect(await eventCount()).toBe(4);
  });

  it('counts a partial last line as malformed and still ingests the complete lines', async () => {
    fs.writeFileSync(path.join(spool, 'a.ndjson'), `${line('session.start', start, { native: 'sessionStart' })}\n${toolCall(1)}\n{"v":1,"type":"tool.ca`);
    const ingester = makeIngester();
    const result = ingester.ingestOnce();
    expect(result).toMatchObject({ files: 1, events: 2, malformed: 1 });
    expect(ingester.status().malformed).toBe(1);
    expect(await eventCount()).toBe(2);
  });

  it('recovers a claimed .done file left by a crashed pass and never deletes unread data', async () => {
    fs.writeFileSync(path.join(spool, 'a.ndjson.done'), `${line('session.start', start, { native: 'sessionStart' })}\n${toolCall(1)}\n`);
    const ingester = makeIngester();
    expect(ingester.ingestOnce()).toMatchObject({ files: 1, events: 2 });
    expect(fs.readdirSync(spool)).toEqual([]);
  });

  it('leaves the spool untouched when the pass fails and ingests it on the next pass', async () => {
    fs.writeFileSync(path.join(spool, 'a.ndjson'), `${line('session.start', start, { native: 'sessionStart' })}\n${toolCall(1)}\n`);
    const ingester = makeIngester();
    db.$sqlite.exec('PRAGMA query_only = 1');
    expect(ingester.ingestOnce()).toBeNull();
    expect(ingester.status()).toMatchObject({ failures: 1 });
    expect(fs.readdirSync(spool)).toEqual(['a.ndjson.done']);
    db.$sqlite.exec('PRAGMA query_only = 0');
    expect(ingester.ingestOnce()).toMatchObject({ files: 1, events: 2 });
    expect(fs.readdirSync(spool)).toEqual([]);
    expect(await eventCount()).toBe(2);
  });
});
