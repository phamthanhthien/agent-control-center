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
      setMemorySetting: async (workspace, key, value) => void calls.push(['setting', workspace, key, value]),
      memoryBulk: async (op, ids) => (
        calls.push(['bulk', op, ids]),
        ids.includes('MISSING1') ? { ok: false as const, message: 'No memory MISSING1' } : { ok: true as const, count: ids.length }
      ),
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

function postJson(app: ReturnType<typeof createApp>, url: string, body: unknown, headers: Record<string, string> = {}) {
  return app.request('http://localhost' + url, {
    method: 'POST',
    headers: { host: 'localhost', authorization: 'Bearer secret', 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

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

describe('memory setting and bulk routes', () => {
  it('answer 503 without services and 403 for a foreign Origin', async () => {
    expect((await putJson(createApp(container, 'secret'), '/api/v1/memory/setting', { workspace: '*', key: 'auto_review', value: 'tag' })).status).toBe(503);
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { writes: services });
    const body = { workspace: '*', key: 'auto_review', value: 'tag' };
    expect((await putJson(app, '/api/v1/memory/setting', body, { origin: 'http://evil.example' })).status).toBe(403);
    expect((await postJson(app, '/api/v1/memory/bulk', { op: 'approve', ids: ['ABCDEF1'] }, { host: 'evil.example' })).status).toBe(403);
    expect((await postJson(createApp(container, 'secret'), '/api/v1/memory/bulk', { op: 'approve', ids: ['ABCDEF1'] })).status).toBe(503);
    expect(calls).toEqual([]);
  });

  it('set or clear a setting and refuse unknown keys and out-of-range values', async () => {
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { writes: services });
    const bad: unknown[] = [
      null,
      { workspace: '*', key: 'vectors', value: 'on' },
      { workspace: '*', key: 'auto_review', value: 'always' },
      { workspace: '*', key: 'llm_provider', value: 'auto' },
      { workspace: '*', key: 'daily_llm_limit', value: 501 },
      { workspace: '*', key: 'daily_llm_limit', value: 1.5 },
      { workspace: '*', key: 'review_daily_limit', value: '5' },
      { workspace: '../x', key: 'review_daily_limit', value: 5 },
    ];
    for (const body of bad) expect((await putJson(app, '/api/v1/memory/setting', body)).status).toBe(400);
    expect(calls).toEqual([]);
    for (const body of [
      { workspace: 'repo-1', key: 'llm_provider', value: 'kiro' },
      { workspace: '*', key: 'auto_review', value: null },
      { workspace: '*', key: 'daily_llm_limit', value: 0 },
    ])
      expect((await putJson(app, '/api/v1/memory/setting', body)).status).toBe(200);
    expect(calls).toEqual([
      ['setting', 'repo-1', 'llm_provider', 'kiro'],
      ['setting', '*', 'auto_review', null],
      ['setting', '*', 'daily_llm_limit', 0],
    ]);
  });

  it('run a bulk action, answer 200 with status failed and the message on a failure and 400 for a bad body', async () => {
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { writes: services });
    for (const body of [
      null,
      { op: 'wipe', ids: ['ABCDEF1'] },
      { op: 'approve', ids: [] },
      { op: 'approve', ids: ['../x'] },
      { op: 'approve', ids: Array(201).fill('ABCDEF1') },
    ]) {
      expect((await postJson(app, '/api/v1/memory/bulk', body)).status).toBe(400);
    }
    expect(calls).toEqual([]);
    const ok = await postJson(app, '/api/v1/memory/bulk', { op: 'archive', ids: ['ABCDEF1', 'ABCDEF2'] });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ status: 'ok', count: 2 });
    const failed = await postJson(app, '/api/v1/memory/bulk', { op: 'delete', ids: ['MISSING1'] });
    expect(failed.status).toBe(200);
    expect(await failed.json()).toEqual({ status: 'failed', message: 'No memory MISSING1' });
  });
});
