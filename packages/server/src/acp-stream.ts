import type { SessionEventsPage, StreamRow } from '@acc/db';
import type { AcpApprovals, AcpRowsMessage, AcpSessionState } from './acp.js';

/*
 * Server-Sent Events for the Agents page (GET /api/v1/acp/stream?session=<id>[,<id>]). One hub per server watches while at
 * least one client is connected, so any number of tabs cost one small read per tick. It pushes:
 *   approvals  the cards that wait over every ACP session (the sidebar badge), when they change
 *   state      host state, agents and cards of each subscribed session, when they change
 *   rows       timeline rows of each subscribed session: the whole history first, then each new row, and a row again while
 *              it grows (a reply the agent still writes keeps its seq and is sent again with more text)
 */

export interface AcpStreamSource {
  approvals(): AcpApprovals;
  state(id: string): AcpSessionState | null;
  events(id: string, after: number, limit: number): Promise<SessionEventsPage | null>;
}

export type AcpStreamMessage = { event: 'approvals'; data: AcpApprovals } | { event: 'state'; data: AcpSessionState } | { event: 'rows'; data: AcpRowsMessage };

export interface AcpStreamSubscriber {
  sessions: string[];
  send(message: AcpStreamMessage): void;
}

export interface AcpHub {
  subscribe(sub: AcpStreamSubscriber): () => void;
  size(): number;
  watching(): boolean;
  /** One pass now; resolves when it is done. For tests. */
  tick(): Promise<void>;
}

/** Rows per read, and reads per session per tick, so a long history arrives in a few ticks without blocking the server. */
const PAGE = 1000;
const PAGES_PER_TICK = 5;

interface Cursor {
  /** Highest seq sent. */
  last: number;
  /** Rows sent while they still grew, by seq, as JSON: they are read again until they end. */
  running: Map<number, string>;
}

interface SubState {
  sent: Map<string, string>;
  cursors: Map<string, Cursor>;
}

const isRunning = (row: StreamRow): boolean => Boolean(row.row?.running || row.turn?.running);

export function createAcpHub(source: AcpStreamSource, options: { intervalMs?: number } = {}): AcpHub {
  const intervalMs = options.intervalMs ?? 500;
  const subs = new Map<AcpStreamSubscriber, SubState>();
  let timer: ReturnType<typeof setInterval> | null = null;
  let busy: Promise<void> | null = null;

  const send = (sub: AcpStreamSubscriber, message: AcpStreamMessage) => {
    try {
      sub.send(message);
    } catch {
      // A closed client is removed by its own abort handler.
    }
  };

  /** Send `data` under `key` only when it differs from what this client got last. */
  const push = (sub: AcpStreamSubscriber, state: SubState, key: string, message: AcpStreamMessage) => {
    const json = JSON.stringify(message.data);
    if (state.sent.get(key) === json) return;
    state.sent.set(key, json);
    send(sub, message);
  };

  async function rowsFor(sub: AcpStreamSubscriber, state: SubState, id: string): Promise<void> {
    let cursor = state.cursors.get(id);
    if (!cursor) {
      cursor = { last: 0, running: new Map() };
      state.cursors.set(id, cursor);
    }
    const out: StreamRow[] = [];
    let from = cursor.running.size > 0 ? Math.min(cursor.last, Math.min(...cursor.running.keys()) - 1) : cursor.last;
    for (let i = 0; i < PAGES_PER_TICK; i++) {
      const page = await source.events(id, from, PAGE);
      if (!page) return;
      for (const row of page.rows) {
        const json = JSON.stringify(row);
        const fresh = row.seq > cursor.last;
        const changed = !fresh && cursor.running.has(row.seq) && cursor.running.get(row.seq) !== json;
        if (fresh || changed) out.push(row);
        if (isRunning(row)) cursor.running.set(row.seq, json);
        else cursor.running.delete(row.seq);
      }
      cursor.last = Math.max(cursor.last, page.last);
      if (!page.more) break;
      from = page.last;
    }
    if (out.length > 0) send(sub, { event: 'rows', data: { session: id, rows: out } });
  }

  async function pass(): Promise<void> {
    if (subs.size === 0) return;
    try {
      const approvals = source.approvals();
      const states = new Map<string, AcpSessionState | null>();
      for (const [sub, state] of [...subs]) {
        push(sub, state, 'approvals', { event: 'approvals', data: approvals });
        for (const id of sub.sessions) {
          if (!states.has(id)) states.set(id, source.state(id));
          const current = states.get(id);
          if (current) push(sub, state, `state:${id}`, { event: 'state', data: current });
          // The client may have gone while the rows were read.
          if (subs.has(sub)) await rowsFor(sub, state, id);
        }
      }
    } catch {
      // A failed pass is retried by the next one.
    }
  }

  function tick(): Promise<void> {
    // Ticks never overlap: a slow read makes the next tick wait for it instead of reading twice.
    busy ??= pass().finally(() => {
      busy = null;
    });
    return busy;
  }

  return {
    subscribe(sub) {
      subs.set(sub, { sent: new Map(), cursors: new Map() });
      if (!timer) {
        timer = setInterval(() => void tick(), intervalMs);
        timer.unref?.();
      }
      // A new client gets the current state without waiting for the next interval.
      void tick();
      return () => {
        if (!subs.delete(sub)) return;
        if (subs.size === 0 && timer) {
          clearInterval(timer);
          timer = null;
        }
      };
    },
    size: () => subs.size,
    watching: () => timer !== null,
    tick,
  };
}

/** The `text/event-stream` response of one client. `onBeat` runs with every heartbeat, so an open page keeps the server up. */
export function acpStreamResponse(signal: AbortSignal, sessions: string[], hub: AcpHub, options: { heartbeatMs?: number; onBeat?: () => void } = {}): Response {
  const encoder = new TextEncoder();
  let cleanup = () => {};
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const write = (text: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(text));
        } catch {
          cleanup();
        }
      };
      // Open the stream before the first read, so the browser sees the connection at once.
      write('retry: 2000\n\n: heartbeat\n\n');
      const unsubscribe = hub.subscribe({ sessions, send: (m) => write(`event: ${m.event}\ndata: ${JSON.stringify(m.data)}\n\n`) });
      const beat = setInterval(() => {
        write(': heartbeat\n\n');
        options.onBeat?.();
      }, options.heartbeatMs ?? 15_000);
      cleanup = () => {
        if (closed) return;
        closed = true;
        clearInterval(beat);
        unsubscribe();
        signal.removeEventListener('abort', cleanup);
        try {
          controller.close();
        } catch {
          // Already closed by the client.
        }
      };
      if (signal.aborted) cleanup();
      else signal.addEventListener('abort', cleanup);
    },
    cancel() {
      cleanup();
    },
  });
  return new Response(body, {
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    },
  });
}
