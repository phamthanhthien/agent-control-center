import 'server-only';
import { createLiveHub, type LiveHub, type LiveMessage } from '@acc/server/live/hub';

/* Server-Sent Events for the live sessions pages. The hub itself lives in @acc/server (one shared watcher per process,
 * any number of tabs cost a few indexed lookups per tick); this file is the Next response around it for direct mode. */

export { createLiveHub };
export type { LiveHub, LiveMessage, LiveSource, LiveSubscriber, HubOptions } from '@acc/server/live/hub';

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
