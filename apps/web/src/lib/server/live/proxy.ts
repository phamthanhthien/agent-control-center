import 'server-only';
import { serverEndpoint } from '@acc/server/control';
import { accHomeOf, readMode } from '@/lib/server/read-mode';

type Env = Record<string, string | undefined>;

export interface LiveProxyOptions {
  env?: Env;
  /** Where the server listens. Defaults to the discovery file of the ACC home. */
  endpoint?: () => { url: string; token: string } | null;
  /** How long the server may take to answer before the dashboard serves the stream itself. */
  connectMs?: number;
}

/** Only these parameters of the browser's request reach the server; nothing else is forwarded. */
const FORWARDED = ['session', 'since', 'open'] as const;

/** A 403 when the request names an Origin other than the dashboard's own Host (a page on another site reading the stream). */
export function rejectForeignOrigin(request: Request): Response | null {
  const origin = request.headers.get('origin');
  if (origin === null) return null;
  let host: string | null = null;
  try {
    host = new URL(origin).host;
  } catch {
    host = null;
  }
  return host !== null && host.toLowerCase() === (request.headers.get('host') ?? '').toLowerCase()
    ? null
    : new Response('Cross-origin request refused', { status: 403 });
}

/**
 * Same-origin proxy for `GET /api/live/stream` in `ACC_READ_MODE=server`. The browser talks to this Next handler only; the
 * handler adds the server credential, so the token never reaches browser JS, a URL or a frame. Returns null (the caller
 * serves the stream from its own hub) when the mode is direct, the server does not answer or it refuses.
 * Closing the browser stream, or aborting the request, closes the upstream request, which frees the server's subscription.
 */
export async function proxyLiveStream(request: Request, options: LiveProxyOptions = {}): Promise<Response | null> {
  const env = options.env ?? process.env;
  if (readMode(env) !== 'server') return null;
  const target = (options.endpoint ?? (() => serverEndpoint(accHomeOf(env))))();
  if (!target) return null;
  const incoming = new URL(request.url);
  const url = new URL('/api/v1/live/stream', target.url);
  for (const key of FORWARDED) {
    const value = incoming.searchParams.get(key);
    if (value !== null) url.searchParams.set(key, value);
  }
  const headers: Record<string, string> = { authorization: `Bearer ${target.token}`, accept: 'text/event-stream' };
  const lastEventId = request.headers.get('last-event-id');
  if (lastEventId) headers['last-event-id'] = lastEventId;

  const upstream = new AbortController();
  const abort = () => upstream.abort();
  if (request.signal.aborted) return null;
  request.signal.addEventListener('abort', abort, { once: true });
  const connectTimer = setTimeout(abort, options.connectMs ?? 3000);
  try {
    const response = await fetch(url, { headers, signal: upstream.signal });
    clearTimeout(connectTimer);
    if (!response.ok || !response.body) {
      request.signal.removeEventListener('abort', abort);
      void response.body?.cancel().catch(() => undefined);
      return null;
    }
    // Cancelling this body (the browser went away) cancels the upstream body, and with it the server-side subscription.
    return new Response(response.body, {
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      },
    });
  } catch {
    clearTimeout(connectTimer);
    request.signal.removeEventListener('abort', abort);
    return null;
  }
}
