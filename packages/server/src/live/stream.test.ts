import { describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { createContainer } from '../container.js';
import { createLiveHub, type LiveHub, type LiveMessage, type LiveSource, type LiveSubscriber } from './hub.js';
import { createLiveStream, formatMessage, HEARTBEAT, resumePoint } from './stream.js';

const timelineRow = (seq: number) => ({ seq, row: { seq, kind: 'tool', name: `t${seq}`, running: false } }) as never;

/** A hub stand-in that records its subscribers so the test can push messages and see releases. */
function stubHub() {
  const subs = new Set<LiveSubscriber>();
  const hub: LiveHub = {
    subscribe(sub) {
      subs.add(sub);
      return () => void subs.delete(sub);
    },
    size: () => subs.size,
    watching: () => subs.size > 0,
    notify: () => undefined,
  };
  return { hub, subs };
}

async function readFrames(response: Response, count: number): Promise<string[]> {
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let text = '';
  while (text.split('\n\n').length - 1 < count) {
    const { value, done } = await reader.read();
    if (done) break;
    text += decoder.decode(value);
  }
  void reader.cancel();
  return text.split('\n\n').slice(0, count);
}

const wait = async (ok: () => boolean, ms = 1000) => {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 5));
  }
};

describe('live stream frames (golden)', () => {
  it('keeps the frame layout of the dashboard stream and qualifies event ids with the epoch', () => {
    const event: LiveMessage = { event: 'event', id: 7, data: timelineRow(7) };
    expect(formatMessage({ event: 'tree', data: { stamp: 'child' } }, 'e1')).toBe('event: tree\ndata: {"stamp":"child"}\n\n');
    expect(formatMessage(event, 'e1')).toBe(`id: e1:7\nevent: event\ndata: ${JSON.stringify(timelineRow(7))}\n\n`);
    // Updates carry no id, so they never move the client's Last-Event-ID back.
    expect(formatMessage({ event: 'update', data: timelineRow(7) }, 'e1')).toBe(`event: update\ndata: ${JSON.stringify(timelineRow(7))}\n\n`);
    expect(formatMessage({ event: 'session', data: { stamp: 'n3' } }, 'e1')).toBe('event: session\ndata: {"stamp":"n3"}\n\n');
    expect(HEARTBEAT).toBe(': heartbeat\n\n');
  });

  it('reads the resume position from Last-Event-ID or since and flags another epoch', () => {
    expect(resumePoint('e1:12', null, 'e1')).toEqual({ after: 12, foreign: false });
    expect(resumePoint('old:12', null, 'e1')).toEqual({ after: 12, foreign: true });
    expect(resumePoint('12', null, 'e1')).toEqual({ after: 12, foreign: true });
    expect(resumePoint(null, '5', 'e1')).toEqual({ after: 5, foreign: false });
    expect(resumePoint('e1:x', null, 'e1')).toEqual({ after: 0, foreign: false });
    expect(resumePoint(null, null, 'e1')).toEqual({ after: 0, foreign: false });
  });
});

describe('live stream response', () => {
  it('opens with retry and a heartbeat, then sends hub messages as frames', async () => {
    const { hub, subs } = stubHub();
    const stream = createLiveStream(hub, { epoch: 'e1' });
    const response = stream.handle(new Request('http://localhost/api/v1/live/stream?session=s1&since=4'));
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    const [sub] = [...subs];
    expect(sub).toMatchObject({ session: 's1', after: 4 });
    sub.send({ event: 'event', id: 5, data: timelineRow(5) });
    const frames = await readFrames(response, 3);
    expect(frames[0]).toBe('retry: 2000');
    expect(frames[1]).toBe(': heartbeat');
    expect(frames[2]).toContain('id: e1:5\nevent: event');
  });

  it('sends resync once when the client resumes from another server instance, never for the same one', async () => {
    const { hub } = stubHub();
    const stream = createLiveStream(hub, { epoch: 'e2' });
    const foreign = await readFrames(stream.handle(new Request('http://localhost/x?session=s1', { headers: { 'last-event-id': 'e1:9' } })), 3);
    expect(foreign[2]).toBe('event: resync\ndata: {"reason":"epoch"}');
    const same = stream.handle(new Request('http://localhost/x?session=s1', { headers: { 'last-event-id': 'e2:9' } }));
    expect((await readFrames(same, 2)).join('\n')).not.toContain('resync');
  });

  it('rejects an invalid session id', () => {
    const stream = createLiveStream(stubHub().hub);
    expect(stream.handle(new Request('http://localhost/x?session=../etc')).status).toBe(400);
  });

  it('sends heartbeats and reports each one as activity', async () => {
    const { hub } = stubHub();
    let beats = 0;
    const response = createLiveStream(hub, { heartbeatMs: 10 }).handle(new Request('http://localhost/x'), () => (beats += 1));
    expect((await readFrames(response, 4)).slice(2)).toEqual([': heartbeat', ': heartbeat']);
    expect(beats).toBeGreaterThanOrEqual(2);
  });

  it('releases the subscription when the request aborts or the client cancels', async () => {
    const { hub } = stubHub();
    const stream = createLiveStream(hub);
    const controller = new AbortController();
    const aborted = stream.handle(new Request('http://localhost/x?session=s1', { signal: controller.signal }));
    expect(hub.size()).toBe(1);
    controller.abort();
    expect(hub.size()).toBe(0);
    await aborted.body?.cancel().catch(() => undefined);
    const cancelled = stream.handle(new Request('http://localhost/x?session=s1'));
    expect(hub.size()).toBe(1);
    await cancelled.body!.cancel();
    expect(hub.size()).toBe(0);
  });

  it('drops a slow client that leaves too many chunks unread, and keeps serving the others', async () => {
    const { hub, subs } = stubHub();
    const stream = createLiveStream(hub, { maxQueuedChunks: 4 });
    const slow = stream.handle(new Request('http://localhost/x?session=s1'));
    const fast = stream.handle(new Request('http://localhost/x?session=s1'));
    const [slowSub, fastSub] = [...subs];
    const reader = fast.body!.getReader();
    for (let seq = 1; seq <= 10; seq += 1) {
      slowSub.send({ event: 'event', id: seq, data: timelineRow(seq) });
      fastSub.send({ event: 'event', id: seq, data: timelineRow(seq) });
      await reader.read();
    }
    expect(subs.has(slowSub)).toBe(false);
    expect(subs.has(fastSub)).toBe(true);
    // The slow client still reads what was queued, then the stream ends so it reconnects and replays from the database.
    const slowReader = slow.body!.getReader();
    let reads = 0;
    while (!(await slowReader.read()).done) reads += 1;
    expect(reads).toBeLessThanOrEqual(5);
    void reader.cancel();
  });
});

describe('live stream with a real hub', () => {
  it('replays events after a server restart (new epoch) from the sequence the client reports', async () => {
    const events: number[] = [1, 2, 3];
    const source: LiveSource = {
      listMark: async () => `n${events.length}`,
      treeMark: async () => null,
      sessionMark: async (id) =>
        id === 's1'
          ? {
              stamp: `s${events.length}`,
              status: 'ended',
              endedAt: null,
              lastEventAt: '2026-01-01T00:00:00Z',
              maxSeq: events.at(-1) ?? 0,
              counters: { turns: 0, calls: 0, fail: 0, files: 0, mcp: 0, sub: 0, ctx: null },
            }
          : null,
      rows: async (_id, after) => {
        const rows = events.filter((seq) => seq > after).map(timelineRow);
        return { rows, last: events.at(-1) ?? after };
      },
      rowsBySeq: async () => [],
    };
    const hub = createLiveHub(source, { intervalMs: 10 });
    // A restarted server has a new epoch but the same database: the client resumes after seq 2 and gets seq 3 plus a resync.
    const restarted = createLiveStream(hub, { epoch: 'after-restart' });
    const response = restarted.handle(new Request('http://localhost/x?session=s1', { headers: { 'last-event-id': 'before-restart:2' } }));
    const frames = await readFrames(response, 5);
    expect(frames.join('\n')).toContain('event: resync');
    expect(frames.join('\n')).toContain('id: after-restart:3\nevent: event');
    expect(frames.join('\n')).not.toContain('id: after-restart:2');
    await wait(() => hub.size() === 0);
  });
});

describe('GET /api/v1/live/stream', () => {
  const container = createContainer({ home: 'h', schemaVersion: 's', appVersion: 'a' });
  const headers = { host: 'localhost', authorization: 'Bearer secret' };

  it('requires the token and the loopback Host, like every route', async () => {
    const { hub } = stubHub();
    const app = createApp(container, 'secret', { live: createLiveStream(hub) });
    expect((await app.request('http://localhost/api/v1/live/stream', { headers: { host: 'localhost' } })).status).toBe(401);
    expect((await app.request('http://localhost/api/v1/live/stream', { headers: { ...headers, host: 'evil.test' } })).status).toBe(403);
    expect(hub.size()).toBe(0);
    const ok = await app.request('http://localhost/api/v1/live/stream', { headers });
    expect(ok.status).toBe(200);
    expect(ok.headers.get('content-type')).toContain('text/event-stream');
    expect(hub.size()).toBe(1);
    await ok.body!.cancel();
    expect(hub.size()).toBe(0);
  });

  it('answers 503 when the server runs without a live stream', async () => {
    const app = createApp(container, 'secret');
    expect((await app.request('http://localhost/api/v1/live/stream', { headers })).status).toBe(503);
  });
});
