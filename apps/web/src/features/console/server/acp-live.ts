import 'server-only';
import { readApprovals, readSessionState, type ApprovalsState, type SessionState } from './agents';

/* Server-Sent Events for ACP state, so the sidebar badge and the Agents page never poll /api/acp. One shared hub watches
 * the database while at least one client is connected; any number of tabs cost one small read per tick. */

/** What the hub reads. The real source is `acpLiveSource`; tests pass a fake. */
export interface AcpSource {
  approvals(): ApprovalsState;
  state(id: string): SessionState | null;
}

export type AcpMessage = { event: 'approvals'; data: ApprovalsState } | { event: 'state'; data: SessionState };

export interface AcpSubscriber {
  /** Session ids whose cards and host state the client wants. */
  sessions: string[];
  send(message: AcpMessage): void;
}

export interface AcpHub {
  subscribe(sub: AcpSubscriber): () => void;
  size(): number;
  watching(): boolean;
}

export const acpLiveSource: AcpSource = { approvals: readApprovals, state: readSessionState };

export function createAcpHub(source: AcpSource, options: { intervalMs?: number } = {}): AcpHub {
  const intervalMs = options.intervalMs ?? 500;
  const subs = new Set<AcpSubscriber>();
  // What each client was last sent, as JSON, so only a change is sent again.
  const sent = new Map<AcpSubscriber, Map<string, string>>();
  let timer: ReturnType<typeof setInterval> | null = null;

  const push = (sub: AcpSubscriber, key: string, message: AcpMessage) => {
    const last = sent.get(sub);
    const json = JSON.stringify(message.data);
    if (!last || last.get(key) === json) return;
    last.set(key, json);
    try {
      sub.send(message);
    } catch {
      // A closed client is removed by its own abort handler.
    }
  };

  function tick(): void {
    if (subs.size === 0) return;
    try {
      const approvals = source.approvals();
      const states = new Map<string, SessionState | null>();
      for (const sub of subs) {
        push(sub, 'approvals', { event: 'approvals', data: approvals });
        for (const id of sub.sessions) {
          if (!states.has(id)) states.set(id, source.state(id));
          const state = states.get(id);
          if (state) push(sub, `state:${id}`, { event: 'state', data: state });
        }
      }
    } catch {
      // A failed tick is retried by the next one.
    }
  }

  return {
    subscribe(sub) {
      subs.add(sub);
      sent.set(sub, new Map());
      if (!timer) timer = setInterval(tick, intervalMs);
      // A new client gets the current state without waiting for the next interval.
      tick();
      return () => {
        if (!subs.delete(sub)) return;
        sent.delete(sub);
        if (subs.size === 0 && timer) {
          clearInterval(timer);
          timer = null;
        }
      };
    },
    size: () => subs.size,
    watching: () => timer !== null,
  };
}

const KEY = Symbol.for('acc.acp.hub');
type Holder = { [KEY]?: AcpHub };

/** One hub per server process, kept across dev hot reloads. */
export function acpHub(): AcpHub {
  const holder = globalThis as unknown as Holder;
  return (holder[KEY] ??= createAcpHub(acpLiveSource));
}

const ID = /^[\w-]{1,64}$/;

/** Builds the `text/event-stream` response for `GET /api/acp/stream?session=<id>[,<id>]`. */
export function acpStreamResponse(request: Request, hub: AcpHub, options: { heartbeatMs?: number } = {}): Response {
  const raw = new URL(request.url).searchParams.get('session') ?? '';
  const sessions = raw === '' ? [] : raw.split(',');
  if (sessions.length > 10 || sessions.some((id) => !ID.test(id))) return new Response('invalid session', { status: 400 });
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
      const beat = setInterval(() => write(': heartbeat\n\n'), options.heartbeatMs ?? 15_000);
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
