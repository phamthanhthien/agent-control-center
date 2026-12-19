import { readFileSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import path from 'node:path';

/*
 * The web host of the dashboard SPA (apps/dashboard/dist): static files with an `index.html` fallback for client-side
 * routes, and a same-origin `/api/v1/*` proxy to the local ACC server. The bearer token of the server is read from
 * <ACC_HOME>/server.json per request and added here, in Node, so it never reaches the browser. Only loopback is bound
 * and the proxy drops cross-site requests and non-loopback Hosts (CSRF, DNS rebinding), like the Vite dev proxy.
 */

export interface ServerTarget {
  origin: string;
  token: string;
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
const POST_ALLOWED = new Set([
  '/api/v1/ingest/once',
  '/api/v1/library/switches',
  '/api/v1/library/team',
  '/api/v1/settings/privacy/content',
  '/api/v1/settings/privacy/telemetry',
  '/api/v1/settings/config-files/restore',
  '/api/v1/onboarding/init',
]);
/** Agents page writes (start, prompt, cancel, stop, resume, answer a card), the Spec Kit flow writes and the Archify build. */
const POST_PREFIXES = [
  '/api/v1/acp/',
  '/api/v1/speckit/',
  '/api/v1/archify/',
  '/api/v1/library/installed/',
  '/api/v1/library/trash/',
  '/api/v1/library/rules/audit/',
  '/api/v1/install/',
];
/** The Memory, Workspaces and Settings writes of the dashboard, with the methods each one takes. */
const WRITE_ROUTES: Record<string, readonly string[]> = {
  '/api/v1/budget/thresholds': ['PUT', 'DELETE'],
  '/api/v1/memory/switch': ['PUT'],
  '/api/v1/memory/setting': ['PUT'],
  '/api/v1/memory/bulk': ['POST'],
  '/api/v1/memory/item': ['POST'],
  '/api/v1/memory/maintenance': ['POST'],
  '/api/v1/memory/import': ['POST'],
  '/api/v1/memory/promote': ['POST'],
  '/api/v1/memory/unassigned': ['POST'],
  '/api/v1/memory/review': ['POST'],
  '/api/v1/settings': ['POST'],
  '/api/v1/sessions/archive': ['POST'],
  '/api/v1/sessions/delete': ['POST'],
  '/api/v1/workspaces/enabled': ['PUT'],
  '/api/v1/workspaces/sync': ['POST'],
  '/api/v1/workspaces/delete': ['POST'],
  '/api/v1/workspaces/merge': ['POST'],
  '/api/v1/workspaces/add': ['POST'],
  '/api/v1/workspaces/tools': ['POST'],
  '/api/v1/workspaces/project-only': ['POST'],
  '/api/v1/workspaces/project-only/preview': ['POST'],
  '/api/v1/homes/add': ['POST'],
  '/api/v1/homes/pull': ['POST'],
  '/api/v1/homes/remove': ['POST'],
  '/api/v1/homes/reset': ['POST'],
};
/** Writes that run a sync, install a tool, call an LLM CLI or run git (clone, fetch): they get the long timeout. */
const SLOW_WRITE = /^\/api\/v1\/(?:acp\/|install\/|workspaces\/(?:add|tools|project-only|sync|merge)$|homes\/(?:add|pull)$|memory\/review$)/;

const SAFE_METHODS = new Set(['GET', 'HEAD']);

/** Origin, Referer and Sec-Fetch-Site must say same-origin; a write needs a JSON content type or `X-ACC-Request: 1`. */
function crossSiteViolation(method: string, host: string, headers: Record<string, string | string[] | undefined>): string | null {
  const own = `http://${host.toLowerCase()}`;
  const origin = headers.origin;
  if (origin !== undefined && (typeof origin !== 'string' || origin.toLowerCase() !== own)) return 'Cross-origin request';
  const referer = headers.referer;
  if (referer !== undefined) {
    try {
      if (typeof referer !== 'string' || new URL(referer).origin.toLowerCase() !== own) return 'Cross-origin request';
    } catch {
      return 'Cross-origin request';
    }
  }
  const safe = SAFE_METHODS.has(method);
  const site = headers['sec-fetch-site'];
  if (site !== undefined && site !== 'same-origin' && !(site === 'none' && safe)) return 'Cross-site request';
  if (!safe) {
    const type = String(headers['content-type'] ?? '')
      .split(';')[0]
      ?.trim()
      .toLowerCase();
    if (type !== 'application/json' && headers['x-acc-request'] !== '1') return 'Missing request header';
  }
  return null;
}

export type ProxyVerdict = { ok: true } | { ok: false; status: 403 | 405; error: string };

/** Decide whether an `/api` request may go through with the server credential. Pure, for tests. */
export function checkApiRequest(req: { method?: string; url?: string; headers: Record<string, string | string[] | undefined> }): ProxyVerdict {
  const host = String(req.headers.host ?? '');
  if (!LOOPBACK.test(host)) return { ok: false, status: 403, error: 'Forbidden host' };
  const method = (req.method ?? 'GET').toUpperCase();
  const violation = crossSiteViolation(method, host, req.headers);
  if (violation) return { ok: false, status: 403, error: violation };
  const pathname = (req.url ?? '').split('?')[0] ?? '';
  if (!pathname.startsWith('/api/v1/')) return { ok: false, status: 403, error: 'Unknown route' };
  if (method === 'GET' || method === 'HEAD') return { ok: true };
  if (method === 'POST' && (POST_ALLOWED.has(pathname) || POST_PREFIXES.some((prefix) => pathname.startsWith(prefix)))) return { ok: true };
  if (WRITE_ROUTES[pathname]?.includes(method)) return { ok: true };
  return { ok: false, status: 405, error: 'Method not allowed through the dashboard proxy' };
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

/** A file of `root` for the URL path, or null when the path leaves `root` or is not a file. */
export function resolveStaticFile(root: string, urlPath: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) return null;
  const base = path.resolve(root);
  const file = path.resolve(base, `.${path.posix.normalize(`/${decoded}`)}`);
  if (file !== base && !file.startsWith(base + path.sep)) return null;
  try {
    return statSync(file).isFile() ? file : null;
  } catch {
    return null;
  }
}

function send(res: ServerResponse, status: number, body: object): void {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage): Promise<Buffer | undefined> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return chunks.length ? Buffer.concat(chunks) : undefined;
}

async function proxyApi(req: IncomingMessage, res: ServerResponse, home: string): Promise<void> {
  const verdict = checkApiRequest(req);
  if (!verdict.ok) return send(res, verdict.status, { error: verdict.error });
  const target = readServerTarget(home);
  if (!target) return send(res, 503, { status: 'not-running', error: 'No ACC server is running for this home; run acc server start' });
  const body = req.method === 'POST' || req.method === 'PUT' ? await readBody(req) : undefined;
  // An event stream stays open for as long as the page does: no timeout, and it ends when the browser leaves.
  const streaming = String(req.headers.accept ?? '').includes('text/event-stream');
  const abort = new AbortController();
  if (streaming) res.on('close', () => abort.abort());
  try {
    const upstream = await fetch(`${target.origin}${req.url}`, {
      method: req.method,
      // Only what the server needs: its own Host is set by fetch, Origin and cookies stay behind.
      headers: {
        authorization: `Bearer ${target.token}`,
        'x-acc-request': '1',
        accept: String(req.headers.accept ?? 'application/json'),
        ...(body ? { 'content-type': String(req.headers['content-type'] ?? 'application/json') } : {}),
      },
      body: body ? new Uint8Array(body) : undefined,
      // Starting a session in a new worktree runs its setup command first, which can take minutes.
      signal: streaming ? abort.signal : AbortSignal.timeout(req.method !== 'GET' && SLOW_WRITE.test((req.url ?? '').split('?')[0] ?? '') ? 600_000 : 30_000),
    });
    res.statusCode = upstream.status;
    for (const name of ['content-type', 'cache-control', 'content-security-policy', 'x-content-type-options']) {
      const value = upstream.headers.get(name);
      if (value) res.setHeader(name, value);
    }
    if (streaming && upstream.body && upstream.headers.get('content-type')?.startsWith('text/event-stream')) {
      res.setHeader('x-accel-buffering', 'no');
      res.flushHeaders();
      const reader = upstream.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        res.write(value);
      }
      res.end();
      return;
    }
    res.end(Buffer.from(await upstream.arrayBuffer()));
  } catch {
    if (abort.signal.aborted || res.headersSent) return void res.end();
    send(res, 502, { status: 'unreachable', error: 'The ACC server did not answer; run acc server status' });
  }
}

function serveStatic(req: IncomingMessage, res: ServerResponse, root: string): void {
  const method = (req.method ?? 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') return send(res, 405, { error: 'Method not allowed' });
  const urlPath = (req.url ?? '/').split('?')[0] ?? '/';
  const asset = resolveStaticFile(root, urlPath);
  // A missing file with an extension is a real 404 (an asset); any other path is a client route and gets index.html.
  if (!asset && path.extname(urlPath)) return send(res, 404, { error: 'Not found' });
  const file = asset ?? resolveStaticFile(root, '/index.html');
  if (!file) return send(res, 404, { error: 'The dashboard build is missing index.html' });
  const isHtml = file.endsWith('.html');
  res.statusCode = 200;
  res.setHeader('content-type', TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream');
  // Hashed assets never change; the HTML shell must always be fetched again.
  res.setHeader('cache-control', isHtml ? 'no-cache' : urlPath.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache');
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('referrer-policy', 'no-referrer');
  if (isHtml) res.setHeader('x-frame-options', 'DENY');
  const data = readFileSync(file);
  res.setHeader('content-length', data.length);
  res.end(method === 'HEAD' ? undefined : data);
}

export interface WebHostOptions {
  /** Folder of the built SPA (contains `index.html`). */
  dist: string;
  /** ACC home, where `server.json` of the running server is read from. */
  home: string;
}

/** The request handler of the web host. Exported for tests; `startWebHost` listens with it. */
export function createWebHandler(options: WebHostOptions): (req: IncomingMessage, res: ServerResponse) => void {
  return (req, res) => {
    const host = String(req.headers.host ?? '');
    if (!LOOPBACK.test(host)) return send(res, 403, { error: 'Forbidden host' });
    if (req.url?.startsWith('/api/')) {
      void proxyApi(req, res, options.home);
      return;
    }
    serveStatic(req, res, options.dist);
  };
}

/** Listens on loopback only. Resolves once the socket is bound. */
export async function startWebHost(options: WebHostOptions & { port: number; hostname?: string }): Promise<Server> {
  const server = createServer(createWebHandler(options));
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port, options.hostname ?? '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  return server;
}
