import { Hono } from 'hono';
import type { IngestResult } from '@acc/db';
import type { ServerContainer } from './container.js';
import { securityMiddleware } from './security.js';

export interface AppHooks {
  /** Called for every authenticated request except status polls; drives idle exit. */
  onActivity?: () => void;
  /** Called after the shutdown response is sent. */
  onShutdown?: () => void;
  /** Actual bound port for the exact Host allow-list. Unset means bare loopback names (in-process tests). */
  port?: () => number | undefined;
  /** One locked spool pass for POST /api/v1/ingest/once. Unset answers 503. Returns null when the pass failed or was busy. */
  ingestOnce?: () => IngestResult | null;
  /** Request body cap in bytes. */
  maxBodyBytes?: number;
  /** Redacted request log sink. */
  log?: (line: string) => void;
}

export function createApp(container: ServerContainer, token: string, hooks: AppHooks = {}) {
  if (!token) throw new Error('A server token is required');
  const startedAt = container.now().toISOString();
  return new Hono()
    .use(
      '*',
      securityMiddleware({
        token,
        port: () => hooks.port?.(),
        maxBodyBytes: hooks.maxBodyBytes,
        log: hooks.log,
        onActivity: (path) => {
          if (path !== '/api/v1/server/status') hooks.onActivity?.();
        },
      })
    )
    .get('/api/v1/health', (c) => c.json({ status: 'ok' as const, time: container.now().toISOString(), ...container.health }))
    .get('/api/v1/server/status', (c) => c.json({ status: 'ok' as const, pid: process.pid, startedAt, ...container.health }))
    .post('/api/v1/ingest/once', (c) => {
      if (!hooks.ingestOnce) return c.json({ status: 'unavailable' as const }, 503);
      const result = hooks.ingestOnce();
      return c.json({ status: 'ok' as const, ran: result !== null, result });
    })
    .post('/api/v1/server/shutdown', (c) => {
      // Shutdown is an authenticated request, not a signal, so it behaves the same on Windows and POSIX.
      setImmediate(() => hooks.onShutdown?.());
      return c.json({ status: 'stopping' as const }, 202);
    });
}

export type AppType = ReturnType<typeof createApp>;
