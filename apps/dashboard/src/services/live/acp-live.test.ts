import { describe, expect, it, vi } from 'vitest';
import type { AcpSessionState, StreamRow } from '@acc/server-client/browser';
import { createAcpLive, type EventSourceLike } from './acp-live';

class FakeSource implements EventSourceLike {
  onopen: EventSourceLike['onopen'] = null;
  onerror: EventSourceLike['onerror'] = null;
  closed = false;
  private handlers = new Map<string, (ev: MessageEvent<string>) => void>();
  constructor(readonly url: string) {}
  addEventListener(type: string, listener: (ev: MessageEvent<string>) => void) {
    this.handlers.set(type, listener);
  }
  close() {
    this.closed = true;
  }
  emit(type: string, data: unknown) {
    this.handlers.get(type)?.({ data: JSON.stringify(data) } as MessageEvent<string>);
  }
  open() {
    this.onopen?.call(this, new Event('open'));
  }
  fail() {
    this.onerror?.call(this, new Event('error'));
  }
}

const reply = (seq: number, text: string): StreamRow => ({ seq, row: null, turn: { type: 'agent.reply', at: '2026-12-12T10:00:00Z', key: null, text } });

function setup() {
  const sources: FakeSource[] = [];
  const poll = vi.fn(async () => ({ approvals: { enabled: true, count: 2, items: [] }, states: [] as AcpSessionState[] }));
  const live = createAcpLive({
    open: (url) => {
      const source = new FakeSource(url);
      sources.push(source);
      return source;
    },
    poll,
    pollMs: 60_000,
    defer: (fn) => fn(),
  });
  return { live, sources, poll };
}

describe('acpLive', () => {
  it('opens one stream for the union of sessions and reconnects when it changes', () => {
    const { live, sources } = setup();
    const offBadge = live.subscribe({ session: null });
    expect(sources.map((s) => s.url)).toEqual(['/api/v1/acp/stream']);
    const offPage = live.subscribe({ session: 's1' });
    expect(sources.at(-1)!.url).toBe('/api/v1/acp/stream?session=s1');
    expect(sources[0]!.closed).toBe(true);
    offPage();
    expect(live.connectedFor()).toBe('');
    offBadge();
    expect(live.connectedFor()).toBeNull();
    expect(sources.at(-1)!.closed).toBe(true);
  });

  it('hands out approvals, state and rows, keeping the latest version of each seq in order', () => {
    const { live, sources } = setup();
    const approvals = vi.fn();
    const states = vi.fn();
    const rows = vi.fn();
    const status = vi.fn();
    live.subscribe({ session: 's1', approvals, state: states, rows, status });
    const source = sources.at(-1)!;
    source.open();
    expect(status).toHaveBeenLastCalledWith('live');
    source.emit('approvals', { enabled: true, count: 1, items: [] });
    source.emit('state', { id: 's1', status: 'running' });
    source.emit('state', { id: 'other', status: 'running' });
    source.emit('rows', { session: 's1', rows: [reply(2, 'b'), reply(1, 'a')] });
    source.emit('rows', { session: 's1', rows: [reply(2, 'bb')] });
    expect(approvals).toHaveBeenCalledWith({ enabled: true, count: 1, items: [] });
    expect(states).toHaveBeenCalledTimes(1);
    expect(rows.mock.lastCall![0].map((r: StreamRow) => [r.seq, r.turn?.text])).toEqual([
      [1, 'a'],
      [2, 'bb'],
    ]);
    // A late listener gets what is known at once.
    const late = vi.fn();
    live.subscribe({ session: 's1', rows: late });
    expect(late.mock.lastCall![0]).toHaveLength(2);
  });

  it('polls while the stream is down and stops once it is back', async () => {
    const { live, sources, poll } = setup();
    const approvals = vi.fn();
    const status = vi.fn();
    live.subscribe({ session: 's1', approvals, status });
    sources.at(-1)!.fail();
    expect(status).toHaveBeenLastCalledWith('down');
    await vi.waitFor(() => expect(approvals).toHaveBeenCalledWith({ enabled: true, count: 2, items: [] }));
    expect(poll).toHaveBeenCalledWith(['s1']);
    sources.at(-1)!.open();
    expect(live.status()).toBe('live');
  });
});
