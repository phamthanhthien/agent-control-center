import { describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { createContainer } from './container.js';
import { startServer } from './lifecycle.js';

describe('local server', () => {
  it('injects the clock and protects health from unauthenticated or forged requests', async () => {
    const app = createApp({ now: () => new Date('2026-01-01T00:00:00Z') }, 'secret');
    const request = (headers: Record<string, string>) => app.request('http://localhost/api/v1/health', { headers: { host: 'localhost', ...headers } });
    expect((await request({})).status).toBe(401);
    expect((await request({ authorization: 'Bearer secret', host: 'evil.test' })).status).toBe(403);
    expect((await request({ authorization: 'Bearer secret', origin: 'http://evil.test' })).status).toBe(403);
    const response = await request({ authorization: 'Bearer secret' });
    expect(await response.json()).toEqual({ status: 'ok', time: '2026-01-01T00:00:00.000Z' });
    expect(createContainer().now()).toBeInstanceOf(Date);
  });

  it('binds an ephemeral loopback port, rotates credentials and closes', async () => {
    const first = await startServer(createContainer());
    try {
      const response = await fetch(`http://127.0.0.1:${first.port}/api/v1/health`, { headers: { authorization: `Bearer ${first.token}` } });
      expect(response.status).toBe(200);
    } finally {
      await first.close();
    }
    const second = await startServer(createContainer());
    try {
      expect(second.token).not.toBe(first.token);
    } finally {
      await second.close();
    }
  });
});
