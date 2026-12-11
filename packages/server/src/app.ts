import { timingSafeEqual } from 'node:crypto';
import { Hono } from 'hono';
import type { ServerContainer } from './container.js';

function matches(actual: string, expected: string): boolean {
  const a = Buffer.from(actual);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export interface AppHooks {
  /** Called for every authenticated request except status polls; drives idle exit. */
  onActivity?: () => void;
  /** Called after the shutdown response is sent. */
  onShutdown?: () => void;
}

export function createApp(container: ServerContainer, token: string, hooks: AppHooks = {}) {
  if (!token) throw new Error('A server token is required');
  const startedAt = container.now().toISOString();
  return new Hono()
    .use('*', async (c, next) => {
      const host = c.req.header('host') ?? '';
      if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(host)) return c.json({ error: 'Forbidden' }, 403);
      const origin = c.req.header('origin');
      if (origin && origin !== `http://${host}`) return c.json({ error: 'Forbidden' }, 403);
      if (!matches(c.req.header('authorization') ?? '', `Bearer ${token}`)) {
        return c.json({ error: 'Unauthorized' }, 401);
      }
      if (c.req.path !== '/api/v1/server/status') hooks.onActivity?.();
      await next();
    })
    .get('/api/v1/health', (c) => c.json({ status: 'ok' as const, time: container.now().toISOString(), ...container.health }))
    .get('/api/v1/server/status', (c) => c.json({ status: 'ok' as const, pid: process.pid, startedAt, ...container.health }))
    .post('/api/v1/server/shutdown', (c) => {
      // Shutdown is an authenticated request, not a signal, so it behaves the same on Windows and POSIX.
      setImmediate(() => hooks.onShutdown?.());
      return c.json({ status: 'stopping' as const }, 202);
    });
}

export type AppType = ReturnType<typeof createApp>;
