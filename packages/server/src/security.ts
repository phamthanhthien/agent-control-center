import { timingSafeEqual } from 'node:crypto';
import type { MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';

/** Default request body cap for every route. Larger bodies are answered with 413. */
export const DEFAULT_MAX_BODY_BYTES = 1024 * 1024;

const LOOPBACK_NAMES = ['localhost', '127.0.0.1'] as const;

/** Constant-time string comparison that does not leak the expected length through early exit. */
export function constantTimeEqual(actual: string, expected: string): boolean {
  const a = Buffer.from(actual);
  const b = Buffer.from(expected);
  if (a.length !== b.length) {
    // Still do a comparison of equal-length buffers so timing does not depend on where lengths differ.
    timingSafeEqual(b, b);
    return false;
  }
  return timingSafeEqual(a, b);
}

/**
 * Exact Host allow-list. With a known port only `localhost:<port>` and `127.0.0.1:<port>` pass, so a rebinding
 * hostname or a different loopback port is rejected. Without a port (in-process tests) bare loopback names pass.
 */
export function allowedHostValues(port: number | undefined): Set<string> {
  return new Set(LOOPBACK_NAMES.map((name) => (port === undefined ? name : `${name}:${port}`)));
}

export function isAllowedHost(host: string | undefined, port: number | undefined): boolean {
  return host !== undefined && allowedHostValues(port).has(host.toLowerCase());
}

/** An Origin header, when present, must be exactly the server's own http origin for the Host it was sent to. */
export function isAllowedOrigin(origin: string | undefined, host: string): boolean {
  return origin === undefined || origin.toLowerCase() === `http://${host.toLowerCase()}`;
}

/** Custom request header the dashboard and other trusted callers send on writes. A cross-site form cannot set it. */
export const ACC_REQUEST_HEADER = 'x-acc-request';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const BROWSER_SIGNALS = ['origin', 'referer', 'sec-fetch-site'] as const;

type HeaderReader = (name: string) => string | undefined;

/** True when the header set looks like it came from a browser. Non-browser clients (CLI, MCP) send none of these. */
export function looksLikeBrowser(header: HeaderReader): boolean {
  return BROWSER_SIGNALS.some((name) => header(name) !== undefined);
}

/** A write needs `Content-Type: application/json` or `X-ACC-Request: 1`, which an HTML form or sendBeacon cannot send. */
export function hasNonSimpleHeader(header: HeaderReader): boolean {
  const type = (header('content-type') ?? '').split(';')[0]?.trim().toLowerCase();
  return type === 'application/json' || header(ACC_REQUEST_HEADER) === '1';
}

/**
 * Cross-site checks for browser requests: Origin and Referer must be this server's own origin (so `null` and foreign
 * origins fail), `Sec-Fetch-Site` must be `same-origin` (`none` only on reads), and a write must carry a non-simple header.
 * Returns a reason, or null when the request passes. Requests with no browser headers are left to the token check.
 */
export function crossSiteViolation(method: string, host: string, header: HeaderReader): string | null {
  const own = `http://${host.toLowerCase()}`;
  const origin = header('origin');
  if (origin !== undefined && origin.toLowerCase() !== own) return 'Cross-origin request';
  const referer = header('referer');
  if (referer !== undefined) {
    let refererOrigin: string;
    try {
      refererOrigin = new URL(referer).origin.toLowerCase();
    } catch {
      return 'Cross-origin request';
    }
    if (refererOrigin !== own) return 'Cross-origin request';
  }
  const safe = SAFE_METHODS.has(method.toUpperCase());
  const site = header('sec-fetch-site')?.toLowerCase();
  if (site !== undefined && site !== 'same-origin' && !(site === 'none' && safe)) return 'Cross-site request';
  if (!safe && looksLikeBrowser(header) && !hasNonSimpleHeader(header)) return 'Missing request header';
  return null;
}

/** Replace the credential, and any query string, so request lines are safe to write to a log. */
export function redactForLog(text: string, token: string): string {
  const withoutQuery = text.replace(/\?.*$/, '?[redacted]');
  return token ? withoutQuery.split(token).join('[redacted]') : withoutQuery;
}

export interface SecurityOptions {
  token: string;
  /** Actual bound port, read per request because it is only known after listening. */
  port: () => number | undefined;
  maxBodyBytes?: number;
  onActivity?: (path: string) => void;
  /** Receives one redacted line per request. Never contains headers, query strings or the token. */
  log?: (line: string) => void;
}

/** Host, Origin, bearer token and payload cap checks, in that order, plus redacted request logging. */
export function securityMiddleware(options: SecurityOptions): MiddlewareHandler {
  const expected = `Bearer ${options.token}`;
  const limit = bodyLimit({
    maxSize: options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES,
    onError: (c) => c.json({ error: 'Payload too large' }, 413),
  });
  return async (c, next) => {
    const host = c.req.header('host');
    const reject = (status: 401 | 403, error: string) => {
      options.log?.(redactForLog(`${c.req.method} ${c.req.path} ${status}`, options.token));
      return c.json({ error }, status);
    };
    if (!isAllowedHost(host, options.port())) return reject(403, 'Forbidden');
    if (!isAllowedOrigin(c.req.header('origin'), host ?? '')) return reject(403, 'Forbidden');
    if (crossSiteViolation(c.req.method, host ?? '', (name) => c.req.header(name))) return reject(403, 'Forbidden');
    if (!constantTimeEqual(c.req.header('authorization') ?? '', expected)) return reject(401, 'Unauthorized');
    options.onActivity?.(c.req.path);
    const result = await limit(c, next);
    const tooLarge = result instanceof Response ? result : undefined;
    options.log?.(redactForLog(`${c.req.method} ${c.req.path} ${(tooLarge ?? c.res).status}`, options.token));
    return tooLarge;
  };
}
