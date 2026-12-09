import 'server-only';
import type { SessionLive, StreamRow } from '@/lib/server/sessions';

/* Server-Sent Events for the live sessions pages. One shared hub watches the database for as long as at least one client is
 * connected, so any number of tabs cost one ingest and a few indexed lookups per tick, never a re-read of whole sessions. */

/** What the hub needs from the database. The real one is `sessionsLiveSource`; tests pass a fake. */
export interface LiveSource {
  /** Ingests the spool. Sync, called once per tick for all clients. */
  ingest(): void;
  /** Cheap digest of the whole sessions table (aggregate query). */
  listMark(): Promise<string | null>;
  /** Row stamp, status, counters and highest event seq of one session. Null when it does not exist. */
  sessionMark(id: string): Promise<({ stamp: string } & SessionLive) | null>;
  /** Events after `after`, shaped like timeline rows, and the highest seq read. */
  rows(id: string, after: number): Promise<{ rows: StreamRow[]; last: number }>;
  /** The current shape of the events with these seqs: rows the client has and that may have changed in place. */
  rowsBySeq(id: string, seqs: number[]): Promise<StreamRow[]>;
}

/** `session` data of a list stream carries only the stamp; the one of a session stream also carries the live header numbers. */
export type LiveMessage =
  | { event: 'session'; data: { id?: string; stamp: string } & Partial<SessionLive> }
  | { event: 'event'; id: number; data: StreamRow }
  | { event: 'update'; data: StreamRow };

export interface LiveSubscriber {
  /** Session id for a session stream; absent for the sessions list stream. */
  session?: string;
  /** Highest event seq the client already has. Only used by session streams. */
  after: number;
  send(message: LiveMessage): void;
  /** Set by the hub once the client got the current state of its session. */
  primed?: boolean;
  /** Seqs of rows the client shows as running. When one of them ends, the client gets the updated row. */
  open?: Set<number>;
  /** What the client was last sent for each open row, as JSON. A running reply that grew is sent again as an update. */
  last?: Map<number, string>;
}

export interface LiveHub {
  subscribe(sub: LiveSubscriber): () => void;
  /** Number of connected clients. For tests and diagnostics. */
  size(): number;
  /** True while the watch timer runs. */
  watching(): boolean;
}

export interface HubOptions {
  /** How often the database is checked while a client is connected. */
  intervalMs?: number;
  /** How often it is checked while a client shows a running row (a reply that streams), so growing text arrives at once. */
  fastMs?: number;
}

export function createLiveHub(source: LiveSource, options: HubOptions = {}): LiveHub {
  const intervalMs = options.intervalMs ?? 500;
  const fastMs = Math.min(options.fastMs ?? 100, intervalMs);
  let running = false;
  let fast = false;
  const subs = new Set<LiveSubscriber>();
  let timer: ReturnType<typeof setInterval> | null = null;
  let ticking = false;
  let again = false;
  let listMark: string | null | undefined;
  const sessionStamp = new Map<string, string>();

  const deliver = (sub: LiveSubscriber, message: LiveMessage) => {
    try {
      sub.send(message);
    } catch {
      // A closed client is removed by its own abort handler.
    }
  };

  async function tick(): Promise<void> {
    if (ticking) {
      again = true;
      return;
    }
    ticking = true;
    try {
      try {
        source.ingest();
      } catch {
        // Ingest may be locked by a CLI run. Read what is in the database.
      }
      const snapshot = [...subs];
      const listSubs = snapshot.filter((s) => !s.session);
      if (listSubs.length > 0) {
        const mark = await source.listMark();
        // The first mark after the first client connects is the baseline; only later changes are sent.
        if (listMark !== undefined && mark !== null && mark !== listMark) for (const sub of listSubs) deliver(sub, { event: 'session', data: { stamp: mark } });
        if (mark !== null) listMark = mark;
      }
      const ids = new Set(snapshot.flatMap((s) => (s.session ? [s.session] : [])));
      let anyRunning = false;
      for (const id of ids) {
        const mark = await source.sessionMark(id);
        if (!mark) continue;
        if (mark.status === 'running') anyRunning = true;
        const targets = snapshot.filter((s) => s.session === id && subs.has(s));
        const prev = sessionStamp.get(id);
        const changed = prev !== undefined && prev !== mark.stamp;
        // A new client first gets the current header numbers, so it never has to ask the page for them.
        for (const sub of targets) {
          if (changed || !sub.primed) deliver(sub, { event: 'session', data: { id, ...mark } });
          sub.primed = true;
        }
        sessionStamp.set(id, mark.stamp);
        // Clients may be at different positions (resume): read once per distinct position.
        const reads = new Map<number, Promise<{ rows: StreamRow[]; last: number }>>();
        for (const sub of targets) {
          if (sub.after >= mark.maxSeq) continue;
          const from = sub.after;
          let read = reads.get(from);
          if (!read) {
            read = source.rows(id, from);
            reads.set(from, read);
          }
          const { rows, last } = await read;
          if (!subs.has(sub)) continue;
          for (const row of rows) {
            deliver(sub, { event: 'event', id: row.seq, data: row });
            if (row.row?.running || row.turn?.running) {
              (sub.open ??= new Set()).add(row.seq);
              (sub.last ??= new Map()).set(row.seq, JSON.stringify(row));
            }
          }
          sub.after = Math.max(sub.after, last);
        }
        // Rows the client shows as running may have ended since: send them again as updates.
        const watching = targets.filter((s) => s.open && s.open.size > 0 && subs.has(s));
        if (watching.length > 0) {
          const seqs = [...new Set(watching.flatMap((s) => [...s.open!]))];
          const now = new Map((await source.rowsBySeq(id, seqs)).map((row) => [row.seq, row]));
          for (const sub of watching) {
            if (!subs.has(sub)) continue;
            for (const seq of [...sub.open!]) {
              const row = now.get(seq);
              if (row?.row?.running || row?.turn?.running) {
                // Still running: a reply that grew goes out again, a tool call that did not change stays quiet.
                const json = JSON.stringify(row);
                if (sub.last?.get(seq) !== json) {
                  (sub.last ??= new Map()).set(seq, json);
                  deliver(sub, { event: 'update', data: row! });
                }
                continue;
              }
              sub.open!.delete(seq);
              sub.last?.delete(seq);
              if (row) deliver(sub, { event: 'update', data: row });
            }
          }
        }
      }
      running = anyRunning;
    } catch {
      // A failed tick is retried by the next one.
    } finally {
      ticking = false;
      retime();
      if (again) {
        again = false;
        void tick();
      }
    }
  }

  /** Check often while a viewed session runs or a client shows a running row, at the normal pace otherwise. */
  function retime() {
    if (!timer) return;
    // A session page is open: a reply that starts must show within a few hundred ms, so it never waits for the slow pace.
    const wantFast = running || [...subs].some((s) => Boolean(s.session) || (s.open && s.open.size > 0));
    if (wantFast === fast) return;
    fast = wantFast;
    clearInterval(timer);
    timer = setInterval(() => void tick(), fast ? fastMs : intervalMs);
  }

  function stop() {
    if (timer) clearInterval(timer);
    timer = null;
    fast = false;
    running = false;
    listMark = undefined;
    sessionStamp.clear();
  }

  return {
    subscribe(sub) {
      subs.add(sub);
      if (!timer) timer = setInterval(() => void tick(), intervalMs);
      retime();
      // A new client gets its backlog (resume) without waiting for the next interval.
      void tick();
      return () => {
        if (!subs.delete(sub)) return;
        if (![...subs].some((s) => s.session === sub.session)) {
          if (sub.session) sessionStamp.delete(sub.session);
        }
        if (subs.size === 0) stop();
      };
    },
    size: () => subs.size,
    watching: () => timer !== null,
  };
}

/** Wire format of one message. A comment line (`: heartbeat`) keeps proxies and the browser from closing an idle stream. */
export function formatMessage(message: LiveMessage): string {
  // An update has no id: it must not move the `Last-Event-ID` of the client back to a seq it already passed.
  const id = message.event === 'event' ? `id: ${message.id}\n` : '';
  return `${id}event: ${message.event}\ndata: ${JSON.stringify(message.data)}\n\n`;
}

export const HEARTBEAT = ': heartbeat\n\n';
const ID = /^[\w-]{1,64}$/;

export interface StreamOptions {
  heartbeatMs?: number;
}

/**
 * Builds the `text/event-stream` response for `GET /api/live/stream`. `Last-Event-ID` (sent by the browser on reconnect)
 * or `?since=<seq>` (first connect) says which events the client already has. Everything is released when the request is
 * aborted or the client cancels the stream.
 */
export function liveStreamResponse(request: Request, hub: LiveHub, options: StreamOptions = {}): Response {
  const url = new URL(request.url);
  const idParam = url.searchParams.get('session') ?? undefined;
  if (idParam !== undefined && !ID.test(idParam)) return new Response('invalid session', { status: 400 });
  const rawAfter = request.headers.get('last-event-id') ?? url.searchParams.get('since');
  const parsed = rawAfter === null ? 0 : Number(rawAfter);
  const after = Number.isInteger(parsed) && parsed >= 0 ? parsed : 0;
  const open = new Set(
    (url.searchParams.get('open') ?? '')
      .split(',')
      .map(Number)
      .filter((n) => Number.isInteger(n) && n > 0)
      .slice(0, 100)
  );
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
      const unsubscribe = hub.subscribe({ session: idParam, after, open, send: (message) => write(formatMessage(message)) });
      const beat = setInterval(() => write(HEARTBEAT), options.heartbeatMs ?? 15_000);
      cleanup = () => {
        if (closed) return;
        closed = true;
        clearInterval(beat);
        unsubscribe();
        request.signal.removeEventListener('abort', cleanup);
        try {
          controller.close();
        } catch {
          // Already closed by the client.
        }
      };
      if (request.signal.aborted) cleanup();
      else request.signal.addEventListener('abort', cleanup);
      // Tell the browser how long to wait before it reconnects on its own, and open the stream right away.
      write(`retry: 2000\n\n${HEARTBEAT}`);
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(body, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
}
