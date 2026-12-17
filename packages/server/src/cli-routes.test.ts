import { describe, expect, it } from 'vitest';
import { createApp, type CliServices } from './app.js';
import { createContainer } from './container.js';

const container = createContainer({ home: 'test-home', schemaVersion: 'test-schema', appVersion: 'test-app' });

function fake(): { services: CliServices; calls: unknown[] } {
  const calls: unknown[] = [];
  return {
    calls,
    services: { dbOp: async (op, args) => (calls.push([op, args]), op === 'known' ? { result: { ok: args } } : null) },
  };
}

function post(app: ReturnType<typeof createApp>, body: unknown, token = 'secret') {
  return app.request('http://localhost/api/v1/cli/db-op', {
    method: 'POST',
    headers: { host: 'localhost', authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

describe('CLI database operation route', () => {
  it('answers 503 until the services are injected and needs the token', async () => {
    expect((await post(createApp(container, 'secret'), { op: 'known' })).status).toBe(503);
    const { services } = fake();
    expect((await post(createApp(container, 'secret', { cli: services }), { op: 'known' }, 'wrong')).status).toBe(401);
  });

  it('runs a named operation and refuses bad bodies and unknown names', async () => {
    const { services, calls } = fake();
    const app = createApp(container, 'secret', { cli: services });
    for (const body of ['x', {}, { op: 5 }, { op: 'known', args: [] }, { op: 'known', args: 'a' }, { op: 'unknown' }]) {
      expect((await post(app, body)).status).toBe(400);
    }
    expect(await (await post(app, { op: 'known', args: { id: 'a' } })).json()).toEqual({ result: { ok: { id: 'a' } } });
    expect(await (await post(app, { op: 'known' })).json()).toEqual({ result: { ok: {} } });
    expect(calls.at(-1)).toEqual(['known', {}]);
  });
});
