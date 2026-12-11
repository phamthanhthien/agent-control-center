import { describe, expect, it } from 'vitest';
import { createLocalServerClient } from './client.js';
import { createContainer } from './container.js';
import { startServer } from './lifecycle.js';

describe('local server client', () => {
  it('reads typed health from the authenticated loopback server', async () => {
    const container = createContainer({ home: 'test-home', schemaVersion: 'test-schema', appVersion: 'test-app' });
    const server = await startServer({ ...container, now: () => new Date('2026-01-01T00:00:00Z') });
    try {
      const client = createLocalServerClient(`http://127.0.0.1:${server.port}`, server.token);
      const response = await client.api.v1.health.$get();
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ status: 'ok', time: '2026-01-01T00:00:00.000Z', ...container.health });
      const wrong = createLocalServerClient(`http://127.0.0.1:${server.port}`, 'wrong');
      expect((await wrong.api.v1.health.$get()).status).toBe(401);
    } finally {
      await server.close();
    }
  });

  it('rejects non-loopback origins and missing credentials before making a request', () => {
    for (const origin of ['https://localhost', 'http://example.com', 'http://localhost.evil.test', 'http://user@localhost', 'http://localhost/path']) {
      expect(() => createLocalServerClient(origin, 'secret')).toThrow();
    }
    expect(() => createLocalServerClient('http://localhost', '')).toThrow();
    expect(createContainer({ home: 'test-home', schemaVersion: 'test-schema', appVersion: 'test-app' }).now()).toBeInstanceOf(Date);
  });
});
