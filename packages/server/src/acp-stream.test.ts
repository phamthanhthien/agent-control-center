import { describe, expect, it } from 'vitest';
import type { SessionEventsPage, StreamRow } from '@acc/db';
import type { AcpApprovals, AcpSessionState } from './acp.js';
import { acpStreamResponse, createAcpHub, type AcpStreamMessage, type AcpStreamSource } from './acp-stream.js';

const state = (id: string, over: Partial<AcpSessionState> = {}): AcpSessionState => ({
  id,
  status: 'running',
  hostState: 'idle',
  participants: [],
  lastAgent: null,
  writer: null,
  queue: [],
  hosted: true,
  turnOpen: false,
  permissions: [],
  resumable: false,
  contextPct: null,
  edits: 0,
  kind: 'main',
  depth: 0,
  readonly: false,
  worktreeBranch: null,
  ...over,
});

const reply = (seq: number, text: string, running = false): StreamRow => ({
  seq,
  row: null,
  turn: { type: 'agent.reply', at: '2026-12-12T10:00:00Z', key: 't1', text, ...(running ? { running: true } : {}) },
});

/** A fake source over an in-memory list of rows that a test can grow and edit. */
function fakeSource() {
  const rows: StreamRow[] = [];
  let approvals: AcpApprovals = { enabled: true, count: 0, items: [] };
  const states = new Map<string, AcpSessionState>();
  const source: AcpStreamSource = {
    approvals: () => approvals,
    state: (id) => states.get(id) ?? null,
    events: async (_id, after, limit): Promise<SessionEventsPage> => {
      const page = rows.filter((r) => r.seq > after).slice(0, limit);
      return { rows: page, last: page.length ? page[page.length - 1]!.seq : after, more: page.length >= limit };
    },
  };
  return {
    source,
    rows,
    states,
    setApprovals: (next: AcpApprovals) => {
      approvals = next;
    },
  };
}

describe('ACP stream hub', () => {
  it('sends approvals and state once, then only when they change', async () => {
    const fake = fakeSource();
    fake.states.set('s1', state('s1'));
    const hub = createAcpHub(fake.source, { intervalMs: 60_000 });
    const got: AcpStreamMessage[] = [];
    const stop = hub.subscribe({ sessions: ['s1'], send: (m) => got.push(m) });
    await hub.tick();
    await hub.tick();
    expect(got.map((m) => m.event)).toEqual(['approvals', 'state']);
    fake.states.set('s1', state('s1', { hostState: 'running' }));
    fake.setApprovals({ enabled: true, count: 1, items: [{ id: 'p1', sessionId: 's1', title: 'Edit a.ts' }] });
    await hub.tick();
    expect(got.map((m) => m.event)).toEqual(['approvals', 'state', 'approvals', 'state']);
    expect(hub.watching()).toBe(true);
    stop();
    expect(hub.size()).toBe(0);
    expect(hub.watching()).toBe(false);
  });

  it('sends the history, then new rows, and a growing row again until it ends', async () => {
    const fake = fakeSource();
    fake.rows.push(reply(1, 'first'), reply(2, 'Hel', true));
    const hub = createAcpHub(fake.source, { intervalMs: 60_000 });
    const rows: StreamRow[][] = [];
    const stop = hub.subscribe({ sessions: ['s1'], send: (m) => m.event === 'rows' && rows.push(m.data.rows) });
    await hub.tick();
    expect(rows.map((batch) => batch.map((r) => r.seq))).toEqual([[1, 2]]);
    await hub.tick();
    expect(rows).toHaveLength(1);
    fake.rows[1] = reply(2, 'Hello', true);
    fake.rows.push(reply(3, 'next'));
    await hub.tick();
    expect(rows[1]!.map((r) => [r.seq, r.turn?.text])).toEqual([
      [2, 'Hello'],
      [3, 'next'],
    ]);
    fake.rows[1] = reply(2, 'Hello.');
    await hub.tick();
    expect(rows[2]!.map((r) => [r.seq, r.turn?.text, r.turn?.running])).toEqual([[2, 'Hello.', undefined]]);
    // Ended rows are not read again.
    await hub.tick();
    expect(rows).toHaveLength(3);
    stop();
  });
});

describe('acpStreamResponse', () => {
  it('opens an event stream, writes the first messages and closes on abort', async () => {
    const fake = fakeSource();
    fake.states.set('s1', state('s1'));
    const hub = createAcpHub(fake.source, { intervalMs: 60_000 });
    const abort = new AbortController();
    const res = acpStreamResponse(abort.signal, ['s1'], hub, { heartbeatMs: 60_000 });
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let text = '';
    while (!text.includes('event: state')) text += decoder.decode((await reader.read()).value);
    expect(text).toContain('retry: 2000');
    expect(text).toContain('event: approvals');
    abort.abort();
    expect(hub.size()).toBe(0);
    expect((await reader.read()).done).toBe(true);
  });
});
