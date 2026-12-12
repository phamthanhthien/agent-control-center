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
    if (!constantTimeEqual(c.req.header('authorization') ?? '', expected)) return reject(401, 'Unauthorized');
    options.onActivity?.(c.req.path);
    const result = await limit(c, next);
    const tooLarge = result instanceof Response ? result : undefined;
    options.log?.(redactForLog(`${c.req.method} ${c.req.path} ${(tooLarge ?? c.res).status}`, options.token));
    return tooLarge;
  };
}
