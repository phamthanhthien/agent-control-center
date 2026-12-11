import { Hono } from 'hono';
import type { IngestResult } from '@acc/db';
import type { ServerContainer } from './container.js';
import type { ReadServices } from './reads.js';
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
  /** Read services behind /summary, /shell, /health/report, /search, /sessions*, /workspaces* and /library/{switches,prompts,agents,tools}, /memory/*, /insights, /budget/*, /integrations/*, /speckit*, /handoffs/* and /threads. Unset answers 503. */
  reads?: ReadServices;
  /** Request body cap in bytes. */
  maxBodyBytes?: number;
  /** Redacted request log sink. */
  log?: (line: string) => void;
}

/** Workspace ids as stored by acc sync (repo folder names). */
const WORKSPACE_ID = /^[A-Za-z0-9._-]{1,100}$/;

/** A real calendar day written `YYYY-MM-DD`. */
function isDay(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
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
    .get('/api/v1/summary', async (c) => (hooks.reads ? c.json(await hooks.reads.summary()) : c.json({ status: 'unavailable' as const }, 503)))
    .get('/api/v1/shell', async (c) => (hooks.reads ? c.json(await hooks.reads.shell()) : c.json({ status: 'unavailable' as const }, 503)))
    .get('/api/v1/health/report', async (c) => (hooks.reads ? c.json(await hooks.reads.health()) : c.json({ status: 'unavailable' as const }, 503)))
    .get('/api/v1/search', async (c) => (hooks.reads ? c.json(await hooks.reads.search()) : c.json({ status: 'unavailable' as const }, 503)))
    .get('/api/v1/sessions', async (c) => {
      if (!hooks.reads) return c.json({ status: 'unavailable' as const }, 503);
      const page = await hooks.reads.sessionsPage(c.req.query());
      return page ? c.json(page) : c.json({ status: 'unavailable' as const }, 503);
    })
    .get('/api/v1/sessions/stamp', async (c) => {
      if (!hooks.reads) return c.json({ status: 'unavailable' as const }, 503);
      const stamp = await hooks.reads.sessionsStamp();
      return stamp ? c.json(stamp) : c.json({ status: 'unavailable' as const }, 503);
    })
    .get('/api/v1/sessions/:id/events', async (c) => {
      if (!hooks.reads) return c.json({ status: 'unavailable' as const }, 503);
      const after = Number(c.req.query('after') ?? '0');
      const limit = Number(c.req.query('limit') ?? '500');
      const page = await hooks.reads.sessionEvents(
        c.req.param('id'),
        Number.isFinite(after) && after >= 0 ? Math.floor(after) : 0,
        Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 500
      );
      return page ? c.json(page) : c.json({ status: 'unavailable' as const }, 503);
    })
    .get('/api/v1/sessions/:id', async (c) => {
      if (!hooks.reads) return c.json({ status: 'unavailable' as const }, 503);
      const summary = await hooks.reads.sessionSummary(c.req.param('id'));
      return summary ? c.json(summary) : c.json({ status: 'not-found' as const }, 404);
    })
    .get('/api/v1/workspaces', async (c) => {
      if (!hooks.reads) return c.json({ status: 'unavailable' as const }, 503);
      const core = await hooks.reads.workspaces();
      return core ? c.json(core) : c.json({ status: 'unavailable' as const }, 503);
    })
    .get('/api/v1/workspaces/:id', async (c) => {
      if (!hooks.reads) return c.json({ status: 'unavailable' as const }, 503);
      const core = await hooks.reads.workspaces(c.req.param('id'));
      if (!core) return c.json({ status: 'unavailable' as const }, 503);
      return core.workspaces.length > 0 ? c.json(core) : c.json({ status: 'not-found' as const }, 404);
    })
    .get('/api/v1/library/switches', async (c) => {
      if (!hooks.reads) return c.json({ status: 'unavailable' as const }, 503);
      const offset = Number(c.req.query('offset') ?? '0');
      const limit = Number(c.req.query('limit') ?? '100');
      const page = await hooks.reads.switches(
        Number.isFinite(offset) && offset >= 0 ? Math.floor(offset) : 0,
        Number.isFinite(limit) && limit >= 0 ? Math.min(Math.floor(limit), 500) : 100
      );
      return page ? c.json(page) : c.json({ status: 'unavailable' as const }, 503);
    })
    .get('/api/v1/library/prompts', async (c) => {
      const data = hooks.reads ? await hooks.reads.libraryPrompts() : null;
      return data ? c.json(data) : c.json({ status: 'unavailable' as const }, 503);
    })
    .get('/api/v1/library/agents', async (c) => {
      const data = hooks.reads ? await hooks.reads.libraryAgents() : null;
      return data ? c.json(data) : c.json({ status: 'unavailable' as const }, 503);
    })
    .get('/api/v1/library/tools', async (c) => {
      const data = hooks.reads ? await hooks.reads.libraryTools() : null;
      return data ? c.json(data) : c.json({ status: 'unavailable' as const }, 503);
    })
    .get('/api/v1/insights', async (c) => {
      if (!hooks.reads) return c.json({ status: 'unavailable' as const }, 503);
      const from = c.req.query('from') ?? '';
      const to = c.req.query('to') ?? '';
      if (!isDay(from) || !isDay(to)) return c.json({ status: 'invalid' as const }, 400);
      const data = await hooks.reads.insights({ from, to });
      return data ? c.json(data) : c.json({ status: 'unavailable' as const }, 503);
    })
    .get('/api/v1/budget/thresholds', async (c) => {
      const data = hooks.reads ? await hooks.reads.budgetThresholds() : null;
      return data ? c.json(data) : c.json({ status: 'unavailable' as const }, 503);
    })
    .get('/api/v1/budget/trend/:id', async (c) => {
      if (!hooks.reads) return c.json({ status: 'unavailable' as const }, 503);
      const id = c.req.param('id');
      if (!/^[A-Za-z0-9._-]{1,100}$/.test(id)) return c.json({ status: 'invalid' as const }, 400);
      const data = await hooks.reads.budgetTrend(id);
      return data ? c.json(data) : c.json({ status: 'unavailable' as const }, 503);
    })
    .get('/api/v1/integrations/targets', async (c) => {
      const data = hooks.reads ? await hooks.reads.integrationsTargets() : null;
      return data ? c.json(data) : c.json({ status: 'unavailable' as const }, 503);
    })
    .get('/api/v1/integrations/mcp', async (c) => {
      const data = hooks.reads ? await hooks.reads.integrationsMcp() : null;
      return data ? c.json(data) : c.json({ status: 'unavailable' as const }, 503);
    })
    .get('/api/v1/speckit', async (c) => {
      const data = hooks.reads ? await hooks.reads.speckit() : null;
      return data ? c.json(data) : c.json({ status: 'unavailable' as const }, 503);
    })
    .get('/api/v1/speckit/extensions', async (c) => {
      const data = hooks.reads ? await hooks.reads.speckitExtensions() : null;
      return data ? c.json(data) : c.json({ status: 'unavailable' as const }, 503);
    })
    .get('/api/v1/handoffs/switches', async (c) => {
      const data = hooks.reads ? await hooks.reads.handoffSwitches() : null;
      return data ? c.json(data) : c.json({ status: 'unavailable' as const }, 503);
    })
    .get('/api/v1/handoffs/repos/:id/sessions/:session', async (c) => {
      if (!hooks.reads) return c.json({ status: 'unavailable' as const }, 503);
      const workspace = c.req.param('id');
      const session = c.req.param('session');
      if (!WORKSPACE_ID.test(workspace) || session.length === 0 || session.length > 200) return c.json({ status: 'invalid' as const }, 400);
      const data = await hooks.reads.handoffSession(session, workspace);
      return data ? c.json(data) : c.json({ status: 'unavailable' as const }, 503);
    })
    .get('/api/v1/handoffs/repos/:id', async (c) => {
      if (!hooks.reads) return c.json({ status: 'unavailable' as const }, 503);
      const id = c.req.param('id');
      if (!WORKSPACE_ID.test(id)) return c.json({ status: 'invalid' as const }, 400);
      const data = await hooks.reads.handoffRepo(id);
      return data ? c.json(data) : c.json({ status: 'unavailable' as const }, 503);
    })
    .get('/api/v1/threads', async (c) => {
      const data = hooks.reads ? await hooks.reads.threads() : null;
      return data ? c.json(data) : c.json({ status: 'unavailable' as const }, 503);
    })
    .get('/api/v1/memory/list', async (c) => {
      const data = hooks.reads ? await hooks.reads.memoryList(c.req.query()) : null;
      return data ? c.json(data) : c.json({ status: 'unavailable' as const }, 503);
    })
    .get('/api/v1/memory/settings', async (c) => {
      const data = hooks.reads ? await hooks.reads.memorySettings() : null;
      return data ? c.json(data) : c.json({ status: 'unavailable' as const }, 503);
    })
    .get('/api/v1/memory/export', async (c) => {
      if (!hooks.reads) return c.json({ status: 'unavailable' as const }, 503);
      const repo = c.req.query('repo') || undefined;
      if (repo && !/^[A-Za-z0-9._-]{1,100}$/.test(repo)) return c.json({ status: 'invalid' as const }, 400);
      const data = await hooks.reads.memoryExport(c.req.query('format') === 'md' ? 'md' : 'json', repo, c.req.query('all') === '1');
      return data ? c.json(data) : c.json({ status: 'unavailable' as const }, 503);
    })
    .get('/api/v1/memory/items/:id', async (c) => {
      if (!hooks.reads) return c.json({ status: 'unavailable' as const }, 503);
      const data = await hooks.reads.memoryDetail(c.req.param('id'));
      return data ? c.json(data) : c.json({ status: 'not-found' as const }, 404);
    })
    .get('/api/v1/memory/repos/:id', async (c) => {
      const data = hooks.reads ? await hooks.reads.memoryRepo(c.req.param('id')) : null;
      return data ? c.json(data) : c.json({ status: 'unavailable' as const }, 503);
    })
    .get('/api/v1/memory/sessions/:id/recalls', async (c) => {
      const data = hooks.reads ? await hooks.reads.memorySessionRecalls(c.req.param('id')) : null;
      return data ? c.json(data) : c.json({ status: 'unavailable' as const }, 503);
    })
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
