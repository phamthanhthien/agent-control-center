import { describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { createContainer } from './container.js';
import type { DashboardServices, OverviewReport } from './dashboard.js';

const container = createContainer({ home: 'test-home', schemaVersion: 'test-schema', appVersion: 'test-app' });
const auth = { host: 'localhost', authorization: 'Bearer secret' };

const overview: OverviewReport = {
  nowMs: 1,
  rulesVersion: '1.0.0',
  machineId: 'm1',
  repos: [{ id: 'repo-a', status: 'synced', drift: 0, rulesOn: 3, lastSyncAt: null, budget: null }],
  drift: { files: 0, repos: [] },
  silentHooks: [],
  week: { sessions: 2, withRules: 1, locked: 0 },
  rules: { total: 4, shared: 2 },
  feed: [],
};

describe('dashboard view routes', () => {
  it('answer 503 until the services are injected, and need the token', async () => {
    const app = createApp(container, 'secret');
    expect((await app.request('http://localhost/api/v1/overview', { headers: auth })).status).toBe(503);
    expect((await app.request('http://localhost/api/v1/hooks/health', { headers: auth })).status).toBe(503);
    expect((await app.request('http://localhost/api/v1/overview', { headers: { host: 'localhost' } })).status).toBe(401);
  });

  it('serve the injected overview and hook health', async () => {
    const dashboard: DashboardServices = {
      overview: async () => overview,
      hookHealth: async () => ({
        rows: [{ tool: 'kiro', repo: 'repo-a', surface: 'cli', scope: 'workspace', lastSeenAt: null, p95Ms: null, status: 'bad', todo: 't1', problem: null }],
      }),
    };
    const app = createApp(container, 'secret', { dashboard });
    const res = await app.request('http://localhost/api/v1/overview', { headers: auth });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(overview);
    const health = await app.request('http://localhost/api/v1/hooks/health', { headers: auth });
    expect(((await health.json()) as { rows: unknown[] }).rows).toHaveLength(1);
  });

  it('answer 503 when a reader has nothing', async () => {
    const app = createApp(container, 'secret', { dashboard: { overview: async () => null, hookHealth: async () => null } });
    expect((await app.request('http://localhost/api/v1/overview', { headers: auth })).status).toBe(503);
    expect((await app.request('http://localhost/api/v1/hooks/health', { headers: auth })).status).toBe(503);
  });
});
