import { readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { homedir } from 'node:os';
import path from 'node:path';
import type { Connect, Plugin } from 'vite';

/*
 * Dev and preview proxy from the page's own origin to the local ACC server (`/api/*` -> http://127.0.0.1:<port>).
 * The port and bearer token are read from <ACC_HOME>/server.json on every request, because the server binds a fresh
 * port each time it starts. The token is added here, in Node, so it never reaches the browser bundle.
 *
 * The proxy only forwards what the dashboard uses: GET reads, POST /api/v1/ingest/once and POST /api/v1/library/switches. It drops cross-site requests
 * (Origin or Sec-Fetch-Site from another site) and requests whose Host is not loopback, so another web page cannot use
 * the injected credential (CSRF, DNS rebinding).
 */

export interface ServerTarget {
  origin: string;
  token: string;
}

export function accHome(env: NodeJS.ProcessEnv = process.env): string {
  return env.ACC_HOME ?? path.join(homedir(), '.acc');
}

/** The running server of this ACC home, or null when server.json is missing or unreadable. */
export function readServerTarget(home: string): ServerTarget | null {
  try {
    const info = JSON.parse(readFileSync(path.join(path.resolve(home), 'server.json'), 'utf8')) as { port?: unknown; token?: unknown };
    if (typeof info.port !== 'number' || !Number.isInteger(info.port) || typeof info.token !== 'string' || !info.token) return null;
    return { origin: `http://127.0.0.1:${info.port}`, token: info.token };
  } catch {
    return null;
  }
}

const LOOPBACK = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i;
const POST_ALLOWED = new Set(['/api/v1/ingest/once', '/api/v1/library/switches']);

export type ProxyVerdict = { ok: true } | { ok: false; status: 403 | 405; error: string };

/** Decide whether a request may go through with the server credential. Pure, for tests. */
export function checkRequest(req: { method?: string; url?: string; headers: Record<string, string | string[] | undefined> }): ProxyVerdict {
  const host = String(req.headers.host ?? '');
  if (!LOOPBACK.test(host)) return { ok: false, status: 403, error: 'Forbidden host' };
  const origin = req.headers.origin;
  if (typeof origin === 'string' && origin !== `http://${host}`) return { ok: false, status: 403, error: 'Cross-origin request' };
  const site = req.headers['sec-fetch-site'];
  if (site === 'cross-site' || site === 'same-site') return { ok: false, status: 403, error: 'Cross-site request' };
  const pathname = (req.url ?? '').split('?')[0] ?? '';
  if (!pathname.startsWith('/api/v1/')) return { ok: false, status: 403, error: 'Unknown route' };
  const method = (req.method ?? 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD') return { ok: true };
  if (method === 'POST' && POST_ALLOWED.has(pathname)) return { ok: true };
  return { ok: false, status: 405, error: 'Method not allowed through the dashboard proxy' };
}

function send(res: ServerResponse, status: number, body: object) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage): Promise<Buffer | undefined> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return chunks.length ? Buffer.concat(chunks) : undefined;
}

function middleware(home: string): Connect.NextHandleFunction {
  return (req, res, next) => {
    if (!req.url?.startsWith('/api/')) return next();
    void (async () => {
      const verdict = checkRequest(req);
      if (!verdict.ok) return send(res, verdict.status, { error: verdict.error });
      const target = readServerTarget(home);
      if (!target) return send(res, 503, { status: 'not-running', error: 'No ACC server is running for this home; run acc server start' });
      const body = req.method === 'POST' ? await readBody(req) : undefined;
      try {
        const upstream = await fetch(`${target.origin}${req.url}`, {
          method: req.method,
          // Only what the server needs: its own Host is set by fetch, Origin and cookies stay behind.
          headers: {
            authorization: `Bearer ${target.token}`,
            accept: String(req.headers.accept ?? 'application/json'),
            ...(body ? { 'content-type': String(req.headers['content-type'] ?? 'application/json') } : {}),
          },
          body: body ? new Uint8Array(body) : undefined,
          signal: AbortSignal.timeout(30_000),
        });
        res.statusCode = upstream.status;
        for (const name of ['content-type', 'cache-control']) {
          const value = upstream.headers.get(name);
          if (value) res.setHeader(name, value);
        }
        res.end(Buffer.from(await upstream.arrayBuffer()));
      } catch {
        send(res, 502, { status: 'unreachable', error: 'The ACC server did not answer; run acc server status' });
      }
    })();
  };
}

/** Adds the `/api` proxy to `vite` (dev) and `vite preview`. */
export function accServerProxy(options: { home?: string } = {}): Plugin {
  const home = options.home ?? accHome();
  return {
    name: 'acc-server-proxy',
    configureServer(server) {
      server.middlewares.use(middleware(home));
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware(home));
    },
  };
}
