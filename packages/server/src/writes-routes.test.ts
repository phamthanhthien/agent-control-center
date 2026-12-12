import { describe, expect, it } from 'vitest';
import { createApp, type WriteServices } from './app.js';
import { createContainer } from './container.js';

const container = createContainer({ home: 'test-home', schemaVersion: 'test-schema', appVersion: 'test-app' });
const LIMITS = { rules: 100, skills: 200, total: 300, bundleSkills: 400 };

function fake(): { services: WriteServices; calls: unknown[] } {
  const calls: unknown[] = [];
  return {
    calls,
    services: {
      saveBudgetLimits: async (limits) => void calls.push(['save', limits]),
      resetBudgetLimits: async () => void calls.push(['reset']),
      setMemorySwitch: async (workspace, key, on) => void calls.push(['switch', workspace, key, on]),
      setWorkspaceEnabled: async (id, enabled) => (calls.push(['enabled', id, enabled]), id !== 'missing'),
    },
  };
}

function send(app: ReturnType<typeof createApp>, method: 'PUT' | 'DELETE', body?: unknown, headers: Record<string, string> = {}) {
  return app.request('http://localhost/api/v1/budget/thresholds', {
    method,
    headers: { host: 'localhost', authorization: 'Bearer secret', 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
}

describe('budget limit mutation routes', () => {
  it('answer 503 until the services are injected and need the token', async () => {
    expect((await send(createApp(container, 'secret'), 'PUT', LIMITS)).status).toBe(503);
    expect((await send(createApp(container, 'secret'), 'DELETE')).status).toBe(503);
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { writes: services });
    expect((await send(app, 'PUT', LIMITS, { authorization: 'Bearer wrong' })).status).toBe(401);
    expect((await send(app, 'DELETE', undefined, { authorization: 'Bearer wrong' })).status).toBe(401);
    expect(calls).toEqual([]);
  });

  it('refuse a foreign Origin and a forged Host before writing anything', async () => {
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { writes: services });
    expect((await send(app, 'PUT', LIMITS, { origin: 'http://evil.example' })).status).toBe(403);
    expect((await send(app, 'DELETE', undefined, { host: 'evil.example' })).status).toBe(403);
    expect(calls).toEqual([]);
  });

  it('save four whole-number limits and refuse anything else', async () => {
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { writes: services });
    const bad: unknown[] = [
      'x',
      [],
      {},
      { ...LIMITS, rules: -1 },
      { ...LIMITS, skills: 1.5 },
      { ...LIMITS, total: 10_000_001 },
      { ...LIMITS, bundleSkills: '4' },
      { rules: 1, skills: 2, total: 3 },
    ];
    for (const body of bad) expect((await send(app, 'PUT', body)).status).toBe(400);
    expect(calls).toEqual([]);
    const ok = await send(app, 'PUT', { ...LIMITS, extra: 'ignored', total: 0 });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ status: 'ok' });
    expect(calls).toEqual([['save', { ...LIMITS, total: 0 }]]);
  });

  it('reset the limits', async () => {
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { writes: services });
    const response = await send(app, 'DELETE');
    expect(response.status).toBe(200);
    expect(calls).toEqual([['reset']]);
  });
});

function putJson(app: ReturnType<typeof createApp>, url: string, body: unknown, headers: Record<string, string> = {}) {
  return app.request('http://localhost' + url, {
    method: 'PUT',
    headers: { host: 'localhost', authorization: 'Bearer secret', 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

describe('memory switch and workspace enabled routes', () => {
  it('answer 503 without services, 401 without the token and 403 for foreign Origin or Host', async () => {
    const body = { workspace: '*', key: 'vectors', on: true };
    expect((await putJson(createApp(container, 'secret'), '/api/v1/memory/switch', body)).status).toBe(503);
    expect((await putJson(createApp(container, 'secret'), '/api/v1/workspaces/enabled', { id: 'a', enabled: true })).status).toBe(503);
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { writes: services });
    expect((await putJson(app, '/api/v1/memory/switch', body, { authorization: 'Bearer wrong' })).status).toBe(401);
    expect((await putJson(app, '/api/v1/memory/switch', body, { origin: 'http://evil.example' })).status).toBe(403);
    expect((await putJson(app, '/api/v1/workspaces/enabled', { id: 'a', enabled: true }, { host: 'evil.example' })).status).toBe(403);
    expect(calls).toEqual([]);
  });

  it('set a memory switch and refuse unknown keys, ids and values', async () => {
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { writes: services });
    const bad: unknown[] = [
      null,
      [],
      { workspace: '*', key: 'llm_provider', on: true },
      { workspace: '*', key: 'inject', on: 'yes' },
      { workspace: '../x', key: 'inject', on: true },
      { key: 'inject', on: true },
    ];
    for (const body of bad) expect((await putJson(app, '/api/v1/memory/switch', body)).status).toBe(400);
    expect(calls).toEqual([]);
    expect((await putJson(app, '/api/v1/memory/switch', { workspace: 'repo-1', key: 'inject', on: false })).status).toBe(200);
    expect((await putJson(app, '/api/v1/memory/switch', { workspace: '*', key: 'confirmed_only', on: true })).status).toBe(200);
    expect(calls).toEqual([
      ['switch', 'repo-1', 'inject', false],
      ['switch', '*', 'confirmed_only', true],
    ]);
  });

  it('turn a workspace off or on, 404 for an unknown one and 400 for a bad body', async () => {
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { writes: services });
    expect((await putJson(app, '/api/v1/workspaces/enabled', { id: 'repo-1', enabled: false })).status).toBe(200);
    expect((await putJson(app, '/api/v1/workspaces/enabled', { id: 'missing', enabled: true })).status).toBe(404);
    expect((await putJson(app, '/api/v1/workspaces/enabled', { id: 'repo-1', enabled: 'no' })).status).toBe(400);
    expect((await putJson(app, '/api/v1/workspaces/enabled', null)).status).toBe(400);
    expect(calls).toEqual([
      ['enabled', 'repo-1', false],
      ['enabled', 'missing', true],
    ]);
  });
});
