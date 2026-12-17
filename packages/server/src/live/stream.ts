import { randomUUID } from 'node:crypto';
import type { LiveHub, LiveMessage } from './hub.js';

/** Wire format of one message. Event ids carry the server epoch (`<epoch>:<seq>`), so an id from an older server instance is detectable. */
export function formatMessage(message: LiveMessage, epoch: string): string {
  // An update has no id: it must not move the `Last-Event-ID` of the client back to a seq it already passed.
  const id = message.event === 'event' ? `id: ${epoch}:${message.id}\n` : '';
  return `${id}event: ${message.event}\ndata: ${JSON.stringify(message.data)}\n\n`;
}

/** A comment line keeps proxies and the browser from closing an idle stream. */
export const HEARTBEAT = ': heartbeat\n\n';
/** Sent once when the client resumes from another server instance: it should refetch instead of trusting its position. */
export const RESYNC = 'event: resync\ndata: {"reason":"epoch"}\n\n';

const ID = /^[\w-]{1,64}$/;

export interface LiveStreamOptions {
  /** Identifies this server instance in event ids. Defaults to a random 8-character value per process. */
  epoch?: string;
  heartbeatMs?: number;
  /** Chunks a client may leave unread before it is disconnected. It reconnects and replays from the database. */
  maxQueuedChunks?: number;
}

/** Where a client resumes from. `foreign` is true when its `Last-Event-ID` came from another instance (or has no epoch). */
export function resumePoint(lastEventId: string | null, since: string | null, epoch: string): { after: number; foreign: boolean } {
  const toSeq = (raw: string) => {
    const n = Number(raw);
    return Number.isInteger(n) && n >= 0 ? n : 0;
  };
  if (lastEventId) {
    const cut = lastEventId.lastIndexOf(':');
    const own = cut > 0 && lastEventId.slice(0, cut) === epoch;
    return { after: toSeq(cut >= 0 ? lastEventId.slice(cut + 1) : lastEventId), foreign: !own };
  }
  return { after: since === null ? 0 : toSeq(since), foreign: false };
}

export interface LiveStream {
  /** Builds the `text/event-stream` response for `GET /api/v1/live/stream`. Released when the request aborts or the client cancels. */
  handle(request: Request, onBeat?: () => void): Response;
  readonly epoch: string;
}

/**
 * The server side of `/api/live/stream`: the same frames as the dashboard's own stream, event ids qualified by the
 * server epoch, a `resync` frame when the client resumes from another instance, and a bound on what a slow client may
 * leave queued. Event seqs are database seqs, so a reconnect replays from the database whatever the epoch.
 */
export function createLiveStream(hub: LiveHub, options: LiveStreamOptions = {}): LiveStream {
  const epoch = options.epoch ?? randomUUID().slice(0, 8);
  const maxQueued = options.maxQueuedChunks ?? 256;
  const encoder = new TextEncoder();
  return {
    epoch,
    handle(request, onBeat) {
      const url = new URL(request.url);
      const session = url.searchParams.get('session') ?? undefined;
      if (session !== undefined && !ID.test(session)) return new Response('invalid session', { status: 400 });
      const { after, foreign } = resumePoint(request.headers.get('last-event-id'), url.searchParams.get('since'), epoch);
      const open = new Set(
        (url.searchParams.get('open') ?? '')
          .split(',')
          .map(Number)
          .filter((n) => Number.isInteger(n) && n > 0)
          .slice(0, 100)
      );
      let cleanup = () => {};
      const body = new ReadableStream<Uint8Array>(
        {
          start(controller) {
            let closed = false;
            const write = (text: string) => {
              if (closed) return;
              // A client that does not read leaves chunks queued. Past the bound it is dropped, never buffered further.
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
            const unsubscribe = hub.subscribe({ session, after, open, send: (message) => write(formatMessage(message, epoch)) });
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
            write(`retry: 2000\n\n${HEARTBEAT}${foreign ? RESYNC : ''}`);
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
