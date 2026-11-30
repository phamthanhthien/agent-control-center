import { afterEach, describe, expect, it } from 'vitest';
import { createLiveHub, formatMessage, liveStreamResponse, type LiveHub, type LiveMessage, type LiveSource } from './stream';
import type { StreamRow, TimelineEvent } from '@/lib/server/sessions';

const row = (seq: number): TimelineEvent => ({
  seq,
  kind: 'tool',
  at: '2026-11-27T04:00:00.000Z',
  name: `tool-${seq}`,
  detail: '',
  ok: true,
  running: false,
  ms: 5,
  path: null,
  op: null,
  added: null,
  removed: null,
  locked: false,
  managed: false,
  calls: null,
  files: null,
  pct: null,
  useId: null,
  turn: null,
  content: null,
});

/** In-memory stand-in for the database. `ingest()` moves queued spool events into the session, like a real ingest. */
function fakeSource() {
  const events: StreamRow[] = [];
  const spool: number[] = [];
  const state = { ingests: 0, reads: [] as number[], marks: 0 };
  const source: LiveSource = {
    ingest() {
      state.ingests += 1;
      for (const seq of spool.splice(0)) events.push({ seq, row: row(seq) });
    },
    async listMark() {
      return `n${events.length}`;
    },
    async sessionMark(id) {
      state.marks += 1;
      if (id !== 's1') return null;
      return {
        stamp: `s1-${events.length}`,
        status: 'running',
        endedAt: null,
        lastEventAt: '2026-11-27T04:00:00.000Z',
        maxSeq: events.at(-1)?.seq ?? 0,
        counters: { turns: 0, calls: events.length, fail: 0, files: 0, mcp: 0, sub: 0, ctx: null },
      };
    },
    async rows(_id, after) {
      state.reads.push(after);
      const rows = events.filter((e) => e.seq > after);
      return { rows, last: rows.at(-1)?.seq ?? after };
    },
  };
  return { source, spool, events, state };
}

const wait = async (ok: () => boolean, ms = 1000) => {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 5));
  }
};

const hubs: LiveHub[] = [];
const make = (source: LiveSource) => {
  const hub = createLiveHub(source, { intervalMs: 10 });
  hubs.push(hub);
  return hub;
};

afterEach(() => {
  hubs.length = 0;
});

/** Reads a stream response into SSE frames until `stop` says enough. */
async function collect(response: Response, stop: (frames: string[]) => boolean) {
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const frames: string[] = [];
  while (!stop(frames)) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value);
    const parts = buffer.split('\n\n');
    buffer = parts.pop()!;
    frames.push(...parts);
  }
  return { frames, reader };
}

const eventsOf = (frames: string[]) => frames.filter((f) => f.includes('event: event')).map((f) => Number(/^id: (\d+)/m.exec(f)![1]));

describe('live stream', () => {
  it('emits new events after ingest, and a session event when the row changes', async () => {
    const fake = fakeSource();
    const hub = make(fake.source);
    const got: LiveMessage[] = [];
    const off = hub.subscribe({ session: 's1', after: 0, send: (m) => got.push(m) });
    await new Promise((r) => setTimeout(r, 40));
    // The first message is the current state of the session, so the client needs no page refresh for its header.
    expect(got.map((m) => m.event)).toEqual(['session']);
    expect(got[0]).toMatchObject({ data: { id: 's1', status: 'running', maxSeq: 0 } });
    fake.spool.push(1, 2);
    await wait(() => got.filter((m) => m.event === 'event').length === 2);
    expect(got.filter((m) => m.event === 'event').map((m) => (m as { id: number }).id)).toEqual([1, 2]);
    expect(got.some((m) => m.event === 'session' && m.data.stamp === 's1-2')).toBe(true);
    // Nothing is read again once the client is up to date.
    const reads = fake.state.reads.length;
    await new Promise((r) => setTimeout(r, 60));
    expect(fake.state.reads.length).toBe(reads);
    off();
  });

  it('tells the list when something changed, without sending rows', async () => {
    const fake = fakeSource();
    const hub = make(fake.source);
    const got: LiveMessage[] = [];
    const off = hub.subscribe({ after: 0, send: (m) => got.push(m) });
    await new Promise((r) => setTimeout(r, 40));
    fake.spool.push(1);
    await wait(() => got.length > 0);
    expect(got).toEqual([{ event: 'session', data: { stamp: 'n1' } }]);
    off();
  });

  it('resumes from Last-Event-ID: only rows after it are sent', async () => {
    const fake = fakeSource();
    fake.spool.push(1, 2, 3, 4, 5);
    fake.source.ingest();
    const hub = make(fake.source);
    const abort = new AbortController();
    const response = liveStreamResponse(new Request('http://x/api/live/stream?session=s1', { headers: { 'Last-Event-ID': '3' }, signal: abort.signal }), hub);
    const { frames } = await collect(response, (f) => eventsOf(f).length >= 2);
    expect(eventsOf(frames)).toEqual([4, 5]);
    expect(frames[0]).toBe('retry: 2000');
    abort.abort();
  });

  it('uses ?since on a first connection and rejects a bad session id', async () => {
    const fake = fakeSource();
    fake.spool.push(1, 2);
    fake.source.ingest();
    const hub = make(fake.source);
    const abort = new AbortController();
    const ok = liveStreamResponse(new Request('http://x/api/live/stream?session=s1&since=1', { signal: abort.signal }), hub);
    expect(ok.headers.get('content-type')).toContain('text/event-stream');
    const { frames } = await collect(ok, (f) => eventsOf(f).length >= 1);
    expect(eventsOf(frames)).toEqual([2]);
    abort.abort();
    expect(liveStreamResponse(new Request('http://x/api/live/stream?session=../etc'), hub).status).toBe(400);
  });

  it('sends a heartbeat comment while idle', async () => {
    const fake = fakeSource();
    const hub = make(fake.source);
    const abort = new AbortController();
    const response = liveStreamResponse(new Request('http://x/api/live/stream', { signal: abort.signal }), hub, { heartbeatMs: 20 });
    const { frames } = await collect(response, (f) => f.filter((x) => x === ': heartbeat').length >= 3);
    expect(frames.filter((x) => x === ': heartbeat').length).toBeGreaterThanOrEqual(3);
    abort.abort();
  });

  it('removes its listener and stops watching when the client aborts or cancels', async () => {
    const fake = fakeSource();
    const hub = make(fake.source);
    const a = new AbortController();
    const first = liveStreamResponse(new Request('http://x/api/live/stream?session=s1', { signal: a.signal }), hub, { heartbeatMs: 10 });
    const second = liveStreamResponse(new Request('http://x/api/live/stream?session=s1'), hub, { heartbeatMs: 10 });
    const reader = first.body!.getReader();
    await reader.read();
    expect(hub.size()).toBe(2);
    expect(hub.watching()).toBe(true);
    a.abort();
    expect(hub.size()).toBe(1);
    await second.body!.cancel();
    expect(hub.size()).toBe(0);
    expect(hub.watching()).toBe(false);
    // No more work once everyone left.
    const ingests = fake.state.ingests;
    await new Promise((r) => setTimeout(r, 60));
    expect(fake.state.ingests).toBe(ingests);
  });

  it('does not leak with many tabs: one tick serves all, and all are released', async () => {
    const fake = fakeSource();
    const hub = make(fake.source);
    const aborts = Array.from({ length: 50 }, () => new AbortController());
    aborts.forEach((a) => liveStreamResponse(new Request('http://x/api/live/stream?session=s1', { signal: a.signal }), hub));
    expect(hub.size()).toBe(50);
    await new Promise((r) => setTimeout(r, 50));
    const perTick = fake.state.ingests;
    expect(perTick).toBeLessThan(15);
    aborts.forEach((a) => a.abort());
    expect(hub.size()).toBe(0);
    expect(hub.watching()).toBe(false);
  });

  it('formats events with an id so the browser can resume', () => {
    expect(formatMessage({ event: 'event', id: 7, data: { seq: 7, row: null } })).toBe('id: 7\nevent: event\ndata: {"seq":7,"row":null}\n\n');
    expect(formatMessage({ event: 'session', data: { stamp: 'x' } })).toBe('event: session\ndata: {"stamp":"x"}\n\n');
  });
});
