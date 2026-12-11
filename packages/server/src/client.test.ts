import { describe, expect, it } from 'vitest';
import { createServer } from 'node:http';
import { connectLocalServer, createLocalServerClient } from './client.js';
import { closeDatabase, openDatabase, schemaDefinitionFingerprint } from '@acc/db';
import { createContainer, createDatabaseContainer } from './container.js';
import { startServer } from './lifecycle.js';

describe('local server client', () => {
  it('reads typed health from the authenticated loopback server', async () => {
    const container = createContainer({ home: 'test-home', schemaVersion: 'test-schema', appVersion: 'test-app' });
    const server = await startServer({ ...container, now: () => new Date('2026-01-01T00:00:00Z') });
    try {
      const client = createLocalServerClient(`http://127.0.0.1:${server.port}`, server.token);
      const response = await client.api.v1.health.$get();
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ status: 'ok', time: '2026-01-01T00:00:00.000Z', ...container.health, index: null });
      const wrong = createLocalServerClient(`http://127.0.0.1:${server.port}`, 'wrong');
      expect((await wrong.api.v1.health.$get()).status).toBe(401);
      const origin = `http://127.0.0.1:${server.port}`;
      const connected = await connectLocalServer(origin, server.token, container.health);
      expect((await connected.api.v1.health.$get()).status).toBe(200);
      await expect(connectLocalServer(origin, 'wrong', container.health)).rejects.toThrow('health check failed (401)');
      await expect(connectLocalServer(origin, server.token, { ...container.health, schemaVersion: 'other' })).rejects.toThrow('schemaVersion mismatch');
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

  it('reports an actionable error when an unrelated service returns malformed JSON', async () => {
    const server = createServer((_request, response) => response.end('not JSON'));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Expected TCP address');
      const expected = createContainer({ home: 'test-home', schemaVersion: '1', appVersion: '1' }).health;
      await expect(connectLocalServer(`http://127.0.0.1:${address.port}`, 'secret', expected)).rejects.toThrow(
        'Invalid local server health response; restart the server'
      );
    } finally {
      await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
    }
  });

  it('rejects a health response that does not report a healthy status', async () => {
    const expected = createContainer({ home: 'test-home', schemaVersion: '1', appVersion: '1' }).health;
    const server = createServer((_request, response) => {
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ ...expected, status: 'error' }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Expected TCP address');
      await expect(connectLocalServer(`http://127.0.0.1:${address.port}`, 'secret', expected)).rejects.toThrow('not healthy');
    } finally {
      await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
    }
  });

  it('reports the authoritative database schema version and rejects a client on a different one', async () => {
    const db = openDatabase(':memory:');
    try {
      const container = createDatabaseContainer({ home: 'test-home', appVersion: 'test-app', sqlite: db.$sqlite });
      expect(container.health.schemaVersion).toBe(schemaDefinitionFingerprint());
      const server = await startServer(container);
      try {
        const origin = `http://127.0.0.1:${server.port}`;
        await connectLocalServer(origin, server.token, container.health);
        await expect(connectLocalServer(origin, server.token, { ...container.health, schemaVersion: 'stale' })).rejects.toThrow('schemaVersion mismatch');
      } finally {
        await server.close();
      }
    } finally {
      closeDatabase(db);
    }
  });
});
