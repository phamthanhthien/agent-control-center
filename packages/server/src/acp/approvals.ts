import { existsSync } from 'node:fs';
import path from 'node:path';
import { closeDatabase, listAcpPermissions, openDatabase, pendingAcpPermissionCount, type AccDatabase } from '@acc/db';

/** The approval cards that wait over every ACP session, as the sidebar badge shows them. Same shape as the dashboard's own read. */
export interface ApprovalsState {
  enabled: boolean;
  count: number;
  items: { id: string; sessionId: string; title: string }[];
}

export type ApprovalsSource = () => ApprovalsState | Promise<ApprovalsState>;

const empty = (enabled: boolean): ApprovalsState => ({ enabled, count: 0, items: [] });

/**
 * Reads the pending cards from `<home>/acc.db`, read-only and without migrating. `enabled` is injected because the
 * `experimental.acp` switch lives in the CLI's machine config, which this package does not import.
 */
export function createApprovalsSource(home: string, enabled: () => boolean): ApprovalsSource {
  const file = path.join(home, 'acc.db');
  return () => {
    const on = enabled();
    if (!on || !existsSync(file)) return empty(on);
    let db: AccDatabase | undefined;
    try {
      db = openDatabase(file, { migrate: false, readOnly: true });
      const rows = listAcpPermissions(db, { status: 'pending', limit: 50 });
      return { enabled: on, count: pendingAcpPermissionCount(db), items: rows.map((row) => ({ id: row.id, sessionId: row.sessionId, title: row.title })) };
    } catch {
      return empty(on);
    } finally {
      if (db) closeDatabase(db);
    }
  };
}

export interface ApprovalsStreamOptions {
  /** How often the source is read while a client is connected. Default 500 ms, like the dashboard's own hub. */
  intervalMs?: number;
  heartbeatMs?: number;
  /** Chunks a client may leave unread before it is disconnected. It reconnects and gets the current state. */
  maxQueuedChunks?: number;
}

export interface ApprovalsStream {
  /** Builds the `text/event-stream` response for `GET /api/v1/acp/approvals/stream`. */
  handle(request: Request, onBeat?: () => void): Response;
  /** Connected clients, for tests and status. */
  size(): number;
}

const HEARTBEAT = ': heartbeat\n\n';

/**
 * `event: approvals` frames: the current state when a client connects, then again only when it changes. One shared timer
 * reads the source while at least one client is connected, so any number of tabs cost one read per tick.
 */
export function createApprovalsStream(source: ApprovalsSource, options: ApprovalsStreamOptions = {}): ApprovalsStream {
  const encoder = new TextEncoder();
  const maxQueued = options.maxQueuedChunks ?? 64;
  const subs = new Set<(json: string) => void>();
  let last: string | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  let reading = false;

  async function tick(): Promise<void> {
    if (reading || subs.size === 0) return;
    reading = true;
    try {
      const json = JSON.stringify(await source());
      if (json === last) return;
      last = json;
      for (const send of [...subs]) send(json);
    } catch {
      // A failed read is retried by the next tick.
    } finally {
      reading = false;
    }
  }

  function subscribe(send: (json: string) => void): () => void {
    subs.add(send);
    // A new client gets the current state at once, even when it has not changed since the last tick.
    if (last !== null) send(last);
    if (!timer) {
      timer = setInterval(() => void tick(), options.intervalMs ?? 500);
      timer.unref();
    }
    void tick();
    return () => {
      if (!subs.delete(send)) return;
      if (subs.size === 0 && timer) {
        clearInterval(timer);
        timer = null;
        last = null;
      }
    };
  }

  return {
    size: () => subs.size,
    handle(request, onBeat) {
      let cleanup = () => {};
      const body = new ReadableStream<Uint8Array>(
        {
          start(controller) {
            let closed = false;
            const write = (text: string) => {
              if (closed) return;
              if (controller.desiredSize !== null && controller.desiredSize <= 0) {
                cleanup();
                return;
              }
              try {
                controller.enqueue(encoder.encode(text));
              } catch {
                cleanup();
              }
            };
            write(`retry: 2000\n\n${HEARTBEAT}`);
            const unsubscribe = subscribe((json) => write(`event: approvals\ndata: ${json}\n\n`));
            const beat = setInterval(() => {
              write(HEARTBEAT);
              // An open stream is activity: a dashboard tab that is open keeps the server from exiting as idle.
              onBeat?.();
            }, options.heartbeatMs ?? 15_000);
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
        },
        new CountQueuingStrategy({ highWaterMark: maxQueued })
      );
      return new Response(body, {
        headers: {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        },
      });
    },
  };
}
