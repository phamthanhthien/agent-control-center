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
