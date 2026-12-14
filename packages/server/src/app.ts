import { Hono } from 'hono';
import type { IngestResult } from '@acc/db';
import type { AcpServices } from './acp.js';
import { isAcpId, parseDecision, parsePromptInput, parseSessionList, parseStartInput } from './acp-input.js';
import { acpStreamResponse, createAcpHub, type AcpHub } from './acp-stream.js';
import type { ServerContainer } from './container.js';
import type { DashboardServices, SwitchChangeInput } from './dashboard.js';
import { ARCHIFY_FILE, FLOW_FEATURE_ID, FLOW_WORKSPACE_ID, parseArchifyBuild, parseDefaultChange, parseNodeChange, type FlowServices } from './flow.js';
import { ITEM_KEY, TRASH_ID, UPDATE_TOKEN, type PackageResult, type PackageServices } from './packages.js';
import type { ReadServices } from './reads.js';
import type { SetupServices } from './setup.js';
import { securityMiddleware } from './security.js';

/** Repo scope the MCP process worked out for its caller (mirrors Scope in @acc/mcp). */
export interface McpScope {
  workspaceId?: string;
  global?: boolean;
  off?: boolean;
}

/** The hot MCP calls the server answers: resume_context, save_handoff and find_repo. Results are the tool results as JSON. */
export interface McpServices {
  resumeContext(input: { cwd: string; scope: McpScope; branch?: string; spec?: string; client?: string }): Promise<unknown>;
  saveHandoff(input: { cwd: string; scope: McpScope; args: Record<string, string>; client?: string }): Promise<unknown>;
  findRepos(query?: string): Promise<unknown>;
}

const HANDOFF_FIELDS = ['goal', 'done', 'decisions', 'next', 'notes'] as const;

function optionalString(value: unknown): string | undefined | null {
  if (value === undefined || value === null) return undefined;
  return typeof value === 'string' ? value : null;
}

function parseScope(value: unknown): McpScope | null {
  if (value === undefined) return {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  const workspaceId = optionalString(v.workspaceId);
  if (workspaceId === null) return null;
  for (const flag of [v.global, v.off]) if (flag !== undefined && typeof flag !== 'boolean') return null;
  return { ...(workspaceId ? { workspaceId } : {}), ...(v.global ? { global: true } : {}), ...(v.off ? { off: true } : {}) };
}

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
  /** MCP tool services behind /mcp/*. Unset answers 503. */
  mcp?: McpServices;
  /** Dashboard view readers behind /overview and /hooks/health. Unset answers 503. */
  dashboard?: DashboardServices;
  /** Setup services behind /machines and /onboarding*. Unset answers 503. */
  setup?: SetupServices;
  /** Library > Packages services (installed items, their updates, the trash, versions) behind /library/{installed,trash,versions}. Unset answers 503. */
  packages?: PackageServices;
  /** Architecture (Archify) and Spec Kit flow services behind /archify*, /speckit/defaults and /speckit/specs/*. Unset answers 503. */
  flow?: FlowServices;
  /** Agents page (ACP) services behind /acp/*. Unset answers 503. */
  acp?: AcpServices;
  /** Poll period of the ACP stream hub in ms (default 500). */
  acpStreamMs?: number;
  /** Request body cap in bytes. */
  maxBodyBytes?: number;
  /** Redacted request log sink. */
  log?: (line: string) => void;
}

/** Workspace ids as stored by acc sync (repo folder names). */
const WORKSPACE_ID = /^[A-Za-z0-9._-]{1,100}$/;

/** Rule ids and skill names are kebab-case file names. */
const ARTIFACT_ID = /^[a-z0-9][a-z0-9._-]{0,119}$/i;

const SWITCH_BATCH_MAX = 500;

/** A batch of switch changes from a request body, or null when any part is malformed. */
function parseSwitchBatch(body: unknown): SwitchChangeInput[] | null {
  if (!Array.isArray(body) || body.length === 0 || body.length > SWITCH_BATCH_MAX) return null;
  const out: SwitchChangeInput[] = [];
  for (const item of body as unknown[]) {
    if (!item || typeof item !== 'object') return null;
    const v = item as Record<string, unknown>;
    if (v.kind !== 'rule' && v.kind !== 'skill') return null;
    if (typeof v.id !== 'string' || !ARTIFACT_ID.test(v.id)) return null;
    if (v.workspaceId !== null && (typeof v.workspaceId !== 'string' || !WORKSPACE_ID.test(v.workspaceId))) return null;
    if (v.state !== 'on' && v.state !== 'off' && v.state !== 'inherit') return null;
    out.push({ kind: v.kind, id: v.id, workspaceId: v.workspaceId, state: v.state });
  }
  return out;
}

/** A real calendar day written `YYYY-MM-DD`. */
function isDay(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
}

/** A write result as a response: the payload on success, the reason with 422 when the service refused. */
function packageAnswer<T extends object>(c: { json: (body: unknown, status?: 422) => Response }, result: PackageResult<T>) {
  if (!result.ok) return c.json({ status: 'rejected' as const, error: result.error }, 422);
  return c.json({ ...result });
}

export function createApp(container: ServerContainer, token: string, hooks: AppHooks = {}) {
  if (!token) throw new Error('A server token is required');
  const startedAt = container.now().toISOString();
  const acp = hooks.acp;
  // One stream hub per app, made on the first stream request.
  let hub: AcpHub | null = null;
  const acpHub = (services: AcpServices): AcpHub =>
    (hub ??= createAcpHub(
      {
        approvals: () => services.approvals(),
        state: (id) => services.state(id),
        events: (id, after, limit) => (hooks.reads ? hooks.reads.sessionEvents(id, after, limit) : Promise.resolve(null)),
      },
      { intervalMs: hooks.acpStreamMs }
    ));
  const unavailable = { status: 'unavailable' as const };
  const invalid = { status: 'invalid' as const, error: 'The request is not valid' };
  return (
    new Hono()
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
      .get('/api/v1/overview', async (c) => {
        const data = hooks.dashboard ? await hooks.dashboard.overview() : null;
        return data ? c.json(data) : c.json({ status: 'unavailable' as const }, 503);
      })
      .get('/api/v1/hooks/health', async (c) => {
        const data = hooks.dashboard ? await hooks.dashboard.hookHealth() : null;
        return data ? c.json(data) : c.json({ status: 'unavailable' as const }, 503);
      })
      .get('/api/v1/library/rules/:id', async (c) => {
        if (!hooks.dashboard) return c.json({ status: 'unavailable' as const }, 503);
        const id = c.req.param('id');
        if (!ARTIFACT_ID.test(id)) return c.json({ status: 'invalid' as const }, 400);
        const data = await hooks.dashboard.ruleDetail(id);
        return data ? c.json(data) : c.json({ status: 'not-found' as const }, 404);
      })
      .get('/api/v1/library/skills/:id', async (c) => {
        if (!hooks.dashboard) return c.json({ status: 'unavailable' as const }, 503);
        const id = c.req.param('id');
        if (!ARTIFACT_ID.test(id)) return c.json({ status: 'invalid' as const }, 400);
        const data = await hooks.dashboard.skillDetail(id);
        return data ? c.json(data) : c.json({ status: 'not-found' as const }, 404);
      })
      .post('/api/v1/library/switches', async (c) => {
        if (!hooks.dashboard) return c.json({ status: 'unavailable' as const }, 503);
        const changes = parseSwitchBatch(await c.req.json().catch(() => null));
        if (!changes) return c.json({ status: 'invalid' as const }, 400);
        const result = await hooks.dashboard.applySwitches(changes);
        return result.ok ? c.json(result) : c.json({ status: 'rejected' as const, errors: result.errors }, 422);
      })
      .get('/api/v1/library/installed', async (c) => {
        const rows = hooks.packages ? await hooks.packages.installed() : null;
        return rows ? c.json({ rows }) : c.json({ status: 'unavailable' as const }, 503);
      })
      .post('/api/v1/library/installed/check', async (c) => {
        if (!hooks.packages) return c.json({ status: 'unavailable' as const }, 503);
        const body = (await c.req.json().catch(() => null)) as { force?: unknown } | null;
        if (!body || typeof body.force !== 'boolean') return c.json({ status: 'invalid' as const }, 400);
        return packageAnswer(c, await hooks.packages.checkUpdates(body.force));
      })
      .post('/api/v1/library/installed/update/plan', async (c) => {
        if (!hooks.packages) return c.json({ status: 'unavailable' as const }, 503);
        const body = (await c.req.json().catch(() => null)) as { key?: unknown } | null;
        if (!body || typeof body.key !== 'string' || !ITEM_KEY.test(body.key)) return c.json({ status: 'invalid' as const }, 400);
        return packageAnswer(c, await hooks.packages.planUpdate(body.key));
      })
      .post('/api/v1/library/installed/update/apply', async (c) => {
        if (!hooks.packages) return c.json({ status: 'unavailable' as const }, 503);
        const body = (await c.req.json().catch(() => null)) as { token?: unknown } | null;
        if (!body || typeof body.token !== 'string' || !UPDATE_TOKEN.test(body.token)) return c.json({ status: 'invalid' as const }, 400);
        return packageAnswer(c, await hooks.packages.applyUpdate(body.token));
      })
      .post('/api/v1/library/installed/remove', async (c) => {
        if (!hooks.packages) return c.json({ status: 'unavailable' as const }, 503);
        const body = (await c.req.json().catch(() => null)) as { key?: unknown } | null;
        if (!body || typeof body.key !== 'string' || !ITEM_KEY.test(body.key)) return c.json({ status: 'invalid' as const }, 400);
        return packageAnswer(c, await hooks.packages.uninstall(body.key));
      })
      .get('/api/v1/library/trash', async (c) => {
        const items = hooks.packages ? await hooks.packages.trash() : null;
        return items ? c.json({ items }) : c.json({ status: 'unavailable' as const }, 503);
      })
      .post('/api/v1/library/trash/restore', async (c) => {
        if (!hooks.packages) return c.json({ status: 'unavailable' as const }, 503);
        const body = (await c.req.json().catch(() => null)) as { id?: unknown } | null;
        if (!body || typeof body.id !== 'string' || !TRASH_ID.test(body.id)) return c.json({ status: 'invalid' as const }, 400);
        return packageAnswer(c, await hooks.packages.restore(body.id));
      })
      .post('/api/v1/library/trash/purge', async (c) => {
        if (!hooks.packages) return c.json({ status: 'unavailable' as const }, 503);
        return packageAnswer(c, await hooks.packages.purgeTrash());
      })
      .get('/api/v1/library/versions', async (c) => {
        const data = hooks.packages ? await hooks.packages.versions() : null;
        return data ? c.json(data) : c.json({ status: 'unavailable' as const }, 503);
      })
      .get('/api/v1/settings/privacy', async (c) => {
        if (!hooks.dashboard) return c.json({ status: 'unavailable' as const }, 503);
        const data = await hooks.dashboard.privacy();
        return data ? c.json(data) : c.json({ status: 'unavailable' as const }, 503);
      })
      .get('/api/v1/settings/system', async (c) => {
        if (!hooks.dashboard) return c.json({ status: 'unavailable' as const }, 503);
        return c.json(await hooks.dashboard.system());
      })
      .post('/api/v1/settings/privacy/content', async (c) => {
        if (!hooks.dashboard) return c.json({ status: 'unavailable' as const }, 503);
        const body = (await c.req.json().catch(() => null)) as { workspaceId?: unknown; on?: unknown } | null;
        if (!body || typeof body.workspaceId !== 'string' || !WORKSPACE_ID.test(body.workspaceId) || typeof body.on !== 'boolean') {
          return c.json({ status: 'invalid' as const }, 400);
        }
        const result = await hooks.dashboard.setContent(body.workspaceId, body.on);
        return result.ok ? c.json({ ok: true as const }) : c.json({ status: 'rejected' as const, error: result.error }, 422);
      })
      .post('/api/v1/settings/privacy/telemetry', async (c) => {
        if (!hooks.dashboard) return c.json({ status: 'unavailable' as const }, 503);
        const body = (await c.req.json().catch(() => null)) as { on?: unknown } | null;
        if (!body || typeof body.on !== 'boolean') return c.json({ status: 'invalid' as const }, 400);
        const result = await hooks.dashboard.setTelemetry(body.on);
        return result.ok ? c.json({ ok: true as const }) : c.json({ status: 'rejected' as const, error: result.error }, 422);
      })
      .get('/api/v1/machines', async (c) => (hooks.setup ? c.json(await hooks.setup.machines()) : c.json({ status: 'unavailable' as const }, 503)))
      .get('/api/v1/onboarding', async (c) => (hooks.setup ? c.json(await hooks.setup.onboarding()) : c.json({ status: 'unavailable' as const }, 503)))
      .post('/api/v1/onboarding/init', async (c) => {
        if (!hooks.setup) return c.json({ status: 'unavailable' as const }, 503);
        const result = await hooks.setup.init();
        return result.ok ? c.json(result) : c.json({ status: 'rejected' as const, error: result.error }, 422);
      })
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
      .get('/api/v1/sessions/:id/detail', async (c) => {
        if (!hooks.reads) return c.json({ status: 'unavailable' as const }, 503);
        const detail = await hooks.reads.sessionDetail(c.req.param('id'));
        return detail ? c.json(detail) : c.json({ status: 'not-found' as const }, 404);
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
      .get('/api/v1/archify', async (c) => (hooks.flow ? c.json(await hooks.flow.archify()) : c.json({ status: 'unavailable' as const }, 503)))
      .post('/api/v1/archify/build', async (c) => {
        if (!hooks.flow) return c.json({ status: 'unavailable' as const }, 503);
        const input = parseArchifyBuild(await c.req.json().catch(() => null));
        return input ? c.json(await hooks.flow.buildArchify(input.workspaceId)) : c.json({ status: 'invalid' as const }, 400);
      })
      .get('/api/v1/archify/files/:file', async (c) => {
        if (!hooks.flow) return c.json({ status: 'unavailable' as const }, 503);
        const file = c.req.param('file');
        if (!ARCHIFY_FILE.test(file)) return c.json({ status: 'invalid' as const }, 400);
        const html = await hooks.flow.archifyFile(file);
        if (html === null) return c.json({ status: 'not-found' as const }, 404);
        // A standalone page with its own script: inline script and style, no network, and only this site may frame it.
        return c.body(html, 200, {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
          'content-security-policy':
            "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src blob: data:; connect-src blob: data:; worker-src blob:; frame-ancestors 'self'",
        });
      })
      .get('/api/v1/speckit/defaults', async (c) => (hooks.flow ? c.json(await hooks.flow.defaults()) : c.json({ status: 'unavailable' as const }, 503)))
      .post('/api/v1/speckit/defaults', async (c) => {
        if (!hooks.flow) return c.json({ status: 'unavailable' as const }, 503);
        const input = parseDefaultChange(await c.req.json().catch(() => null));
        return input ? c.json(await hooks.flow.setDefault(input.step, input.enabled)) : c.json({ status: 'invalid' as const }, 400);
      })
      .get('/api/v1/speckit/specs/:workspace/:feature', async (c) => {
        if (!hooks.flow) return c.json({ status: 'unavailable' as const }, 503);
        const workspace = c.req.param('workspace');
        const feature = c.req.param('feature');
        if (!FLOW_WORKSPACE_ID.test(workspace) || !FLOW_FEATURE_ID.test(feature)) return c.json({ status: 'invalid' as const }, 400);
        const data = await hooks.flow.specFlow(workspace, feature);
        return data ? c.json(data) : c.json({ status: 'not-found' as const }, 404);
      })
      .post('/api/v1/speckit/specs/:workspace/:feature/switch', async (c) => {
        if (!hooks.flow) return c.json({ status: 'unavailable' as const }, 503);
        const workspaceId = c.req.param('workspace');
        const featureId = c.req.param('feature');
        const input = parseNodeChange(await c.req.json().catch(() => null), 'switch');
        if (!input || !FLOW_WORKSPACE_ID.test(workspaceId) || !FLOW_FEATURE_ID.test(featureId)) return c.json({ status: 'invalid' as const }, 400);
        return c.json(await hooks.flow.setNodeSwitch({ workspaceId, featureId, ...input }));
      })
      .post('/api/v1/speckit/specs/:workspace/:feature/reset', async (c) => {
        if (!hooks.flow) return c.json({ status: 'unavailable' as const }, 503);
        const workspaceId = c.req.param('workspace');
        const featureId = c.req.param('feature');
        const input = parseNodeChange(await c.req.json().catch(() => null), 'reset');
        if (!input || !FLOW_WORKSPACE_ID.test(workspaceId) || !FLOW_FEATURE_ID.test(featureId)) return c.json({ status: 'invalid' as const }, 400);
        return c.json(await hooks.flow.resetNodeSwitch({ workspaceId, featureId, ...input }));
      })
      .post('/api/v1/speckit/specs/:workspace/:feature/agent', async (c) => {
        if (!hooks.flow) return c.json({ status: 'unavailable' as const }, 503);
        const workspaceId = c.req.param('workspace');
        const featureId = c.req.param('feature');
        const input = parseNodeChange(await c.req.json().catch(() => null), 'agent');
        if (!input || !FLOW_WORKSPACE_ID.test(workspaceId) || !FLOW_FEATURE_ID.test(featureId)) return c.json({ status: 'invalid' as const }, 400);
        return c.json(await hooks.flow.assignAgent({ workspaceId, featureId, ...input }));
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
      .get('/api/v1/docs', async (c) => (hooks.reads ? c.json(await hooks.reads.docs()) : c.json({ status: 'unavailable' as const }, 503)))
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
      .post('/api/v1/mcp/resume-context', async (c) => {
        if (!hooks.mcp) return c.json({ status: 'unavailable' as const }, 503);
        const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
        const scope = parseScope(body?.scope);
        const branch = optionalString(body?.branch);
        const spec = optionalString(body?.spec);
        const client = optionalString(body?.client);
        if (!body || typeof body.cwd !== 'string' || !body.cwd || !scope || branch === null || spec === null || client === null) {
          return c.json({ status: 'invalid' as const }, 400);
        }
        return c.json(await hooks.mcp.resumeContext({ cwd: body.cwd, scope, branch, spec, client }));
      })
      .post('/api/v1/mcp/save-handoff', async (c) => {
        if (!hooks.mcp) return c.json({ status: 'unavailable' as const }, 503);
        const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
        const scope = parseScope(body?.scope);
        const client = optionalString(body?.client);
        const raw = body?.args;
        if (!body || typeof body.cwd !== 'string' || !body.cwd || !scope || client === null || !raw || typeof raw !== 'object' || Array.isArray(raw)) {
          return c.json({ status: 'invalid' as const }, 400);
        }
        const args: Record<string, string> = {};
        for (const field of HANDOFF_FIELDS) {
          const value = optionalString((raw as Record<string, unknown>)[field]);
          if (value === null) return c.json({ status: 'invalid' as const }, 400);
          if (value !== undefined) args[field] = value;
        }
        return c.json(await hooks.mcp.saveHandoff({ cwd: body.cwd, scope, args, client }));
      })
      .get('/api/v1/mcp/repos', async (c) =>
        hooks.mcp ? c.json(await hooks.mcp.findRepos(c.req.query('query'))) : c.json({ status: 'unavailable' as const }, 503)
      )
      // Agents page (ACP). Reads answer 503 without the services; writes answer { ok, message } like the web app's actions.
      .get('/api/v1/acp/page', async (c) => (acp ? c.json(await acp.page()) : c.json(unavailable, 503)))
      .get('/api/v1/acp/approvals', (c) => (acp ? c.json(acp.approvals()) : c.json(unavailable, 503)))
      .get('/api/v1/acp/sessions/:id/state', (c) => {
        if (!acp) return c.json(unavailable, 503);
        const id = c.req.param('id');
        if (!isAcpId(id)) return c.json(invalid, 400);
        const state = acp.state(id);
        return state ? c.json(state) : c.json({ status: 'not-found' as const }, 404);
      })
      .get('/api/v1/acp/repos/:id', async (c) => {
        if (!acp) return c.json(unavailable, 503);
        const id = c.req.param('id');
        if (!WORKSPACE_ID.test(id)) return c.json(invalid, 400);
        const details = await acp.repo(id);
        return details ? c.json(details) : c.json({ status: 'not-found' as const }, 404);
      })
      .get('/api/v1/acp/agents/:agent/models', async (c) => {
        if (!acp) return c.json(unavailable, 503);
        const agent = c.req.param('agent');
        if (!isAcpId(agent)) return c.json(invalid, 400);
        return c.json(await acp.models(agent, c.req.query('refresh') === '1'));
      })
      .get('/api/v1/acp/stream', (c) => {
        if (!acp) return c.json(unavailable, 503);
        const sessions = parseSessionList(c.req.query('session'));
        if (!sessions) return c.json(invalid, 400);
        return acpStreamResponse(c.req.raw.signal, sessions, acpHub(acp), { onBeat: () => hooks.onActivity?.() });
      })
      .post('/api/v1/acp/sessions', async (c) => {
        if (!acp) return c.json(unavailable, 503);
        const input = parseStartInput(await c.req.json().catch(() => null));
        return input ? c.json(await acp.start(input)) : c.json(invalid, 400);
      })
      .post('/api/v1/acp/sessions/:id/prompt', async (c) => {
        if (!acp) return c.json(unavailable, 503);
        const input = parsePromptInput(c.req.param('id'), await c.req.json().catch(() => null));
        return input ? c.json(await acp.prompt(input)) : c.json(invalid, 400);
      })
      .post('/api/v1/acp/sessions/:id/cancel', async (c) => {
        if (!acp) return c.json(unavailable, 503);
        const id = c.req.param('id');
        return isAcpId(id) ? c.json(await acp.cancel(id)) : c.json(invalid, 400);
      })
      .post('/api/v1/acp/sessions/:id/stop', async (c) => {
        if (!acp) return c.json(unavailable, 503);
        const id = c.req.param('id');
        return isAcpId(id) ? c.json(await acp.stop(id)) : c.json(invalid, 400);
      })
      .post('/api/v1/acp/sessions/:id/resume', async (c) => {
        if (!acp) return c.json(unavailable, 503);
        const id = c.req.param('id');
        return isAcpId(id) ? c.json(await acp.resume(id)) : c.json(invalid, 400);
      })
      .post('/api/v1/acp/permissions/:id', async (c) => {
        if (!acp) return c.json(unavailable, 503);
        const id = c.req.param('id');
        const decision = parseDecision(await c.req.json().catch(() => null));
        if (!isAcpId(id) || !decision) return c.json(invalid, 400);
        return c.json(await acp.answer(id, decision));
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
      })
  );
}

export type AppType = ReturnType<typeof createApp>;
