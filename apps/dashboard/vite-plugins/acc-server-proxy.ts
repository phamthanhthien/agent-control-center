import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { homedir } from 'node:os';
import path from 'node:path';
import type { Connect, Plugin } from 'vite';

/*
 * Dev and preview proxy from the page's own origin to the local ACC server (`/api/*` -> http://127.0.0.1:<port>).
 * The port and bearer token are read from <ACC_HOME>/server.json on every request, because the server binds a fresh
 * port each time it starts. The token is added here, in Node, so it never reaches the browser bundle.
 *
 * The proxy only forwards what the dashboard uses: GET reads, POST /api/v1/ingest/once, POST /api/v1/library/switches, the Privacy switches (POST /api/v1/settings/privacy/*), the config file restore (POST /api/v1/settings/config-files/restore) and the
 * Agents page writes (POST /api/v1/acp/*) and the Memory, Workspaces and Settings writes listed in WRITE_ROUTES. Server-Sent Events (/api/v1/acp/stream) are piped as they arrive. It drops cross-site requests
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
const POST_PREFIXES = ['/api/v1/acp/', '/api/v1/speckit/', '/api/v1/archify/', '/api/v1/library/installed/', '/api/v1/library/trash/', '/api/v1/install/'];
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

/** Decide whether a request may go through with the server credential. Pure, for tests. */
export function checkRequest(req: { method?: string; url?: string; headers: Record<string, string | string[] | undefined> }): ProxyVerdict {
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

const execFileAsync = promisify(execFile);
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const bin = path.join(repo, 'packages/acc/bin/acc.js');

async function startServer(home: string): Promise<void> {
  if (!existsSync(path.join(repo, 'packages/acc/dist/bin.js'))) {
    const pnpm = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';
    // Windows command shims need a shell; the command and arguments are fixed, never user supplied.
    await execFileAsync(pnpm, ['exec', 'turbo', 'run', 'build', '--filter=@ptthien/acc'], { cwd: repo, shell: process.platform === 'win32' });
  }
  await execFileAsync(process.execPath, [bin, 'server', 'start'], { cwd: repo, env: { ...process.env, ACC_HOME: home }, timeout: 30_000 });
}

export function middleware(home: string, start: (() => Promise<void>) | false = () => startServer(home)): Connect.NextHandleFunction {
  let starting: Promise<void> | undefined;
  const ensureStarted = async () => {
    if (!start) return;
    starting ??= start().finally(() => {
      starting = undefined;
    });
    await starting;
  };
  return (req, res, next) => {
    if (!req.url?.startsWith('/api/')) return next();
    void (async () => {
      const verdict = checkRequest(req);
      if (!verdict.ok) return send(res, verdict.status, { error: verdict.error });
      let target = readServerTarget(home);
      if (!target && start) {
        try {
          await ensureStarted();
        } catch {
          /* Report unavailable below. */
        }
        target = readServerTarget(home);
      }
      if (!target) return send(res, 503, { status: 'not-running', error: 'No ACC server is running for this home; run acc server start' });
      const body = req.method === 'POST' || req.method === 'PUT' ? await readBody(req) : undefined;
      // An event stream stays open for as long as the page does: no timeout, and it ends when the browser leaves.
      const streaming = String(req.headers.accept ?? '').includes('text/event-stream');
      const abort = new AbortController();
      if (streaming) res.on('close', () => abort.abort());
      try {
        const forward = (destination: ServerTarget) =>
          fetch(`${destination.origin}${req.url}`, {
            method: req.method,
            // Only what the server needs: its own Host is set by fetch, Origin and cookies stay behind.
            headers: {
              authorization: `Bearer ${destination.token}`,
              'x-acc-request': '1',
              accept: String(req.headers.accept ?? 'application/json'),
              ...(body ? { 'content-type': String(req.headers['content-type'] ?? 'application/json') } : {}),
            },
            body: body ? new Uint8Array(body) : undefined,
            // Starting a session in a new worktree runs its setup command first, which can take minutes.
            signal: streaming
              ? abort.signal
              : AbortSignal.timeout(req.method !== 'GET' && SLOW_WRITE.test((req.url ?? '').split('?')[0] ?? '') ? 600_000 : 30_000),
          });
        let upstream: Response;
        try {
          upstream = await forward(target);
        } catch (error) {
          const code = (error as { cause?: { code?: string } }).cause?.code;
          if (!start || abort.signal.aborted || !['ECONNREFUSED', 'EHOSTUNREACH'].includes(code ?? '')) throw error;
          await ensureStarted();
          const retryTarget = readServerTarget(home);
          if (!retryTarget) throw error;
          upstream = await forward(retryTarget);
        }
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
        if (abort.signal.aborted) return void res.end();
        if (res.headersSent) return void res.end();
        send(res, 502, { status: 'unreachable', error: 'The ACC server did not answer; run acc server status' });
      }
    })();
  };
}

/** Adds the `/api` proxy to `vite` (dev) and `vite preview`. */
export function accServerProxy(options: { home?: string; autoStart?: boolean } = {}): Plugin {
  const home = options.home ?? accHome();
  return {
    name: 'acc-server-proxy',
    configureServer(server) {
      server.middlewares.use(middleware(home, options.autoStart === false ? false : undefined));
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware(home, options.autoStart === false ? false : undefined));
    },
  };
}
