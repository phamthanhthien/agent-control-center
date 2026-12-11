import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createContainer } from '@acc/server/container';
import { writeDiscovery } from '@acc/server/discovery';
import { startServer } from '@acc/server/lifecycle';
import { connectServer, ServerClientError } from './index.js';

const homes: string[] = [];
function home() {
  const value = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-client-'));
  homes.push(value);
  return value;
}
afterEach(() => {
  for (const value of homes.splice(0)) fs.rmSync(value, { recursive: true, force: true });
});

describe('server client', () => {
  it('discovers and authenticates the correct instance', async () => {
    const dir = home();
    const container = createContainer({ home: dir, schemaVersion: 's', appVersion: 'v' });
    const server = await startServer(container);
    try {
      writeDiscovery(dir, {
        port: server.port,
        token: server.token,
        pid: process.pid,
        startedAt: new Date().toISOString(),
        instanceId: container.health.instanceId,
        version: 'v',
        homeId: container.health.homeId,
      });
      const client = await connectServer({ home: dir, expected: container.health });
      expect((await client.api.v1.health.$get()).status).toBe(200);
      await expect(connectServer({ home: dir, expected: { ...container.health, schemaVersion: 'wrong' } })).rejects.toMatchObject({ code: 'incompatible' });
    } finally {
      await server.close();
    }
  });
  it('reports missing discovery and bounded startup failures', async () => {
    const dir = home();
    const expected = createContainer({ home: dir, schemaVersion: 's', appVersion: 'v' }).health;
    await expect(connectServer({ home: dir, expected })).rejects.toMatchObject({ code: 'unavailable' });
    await expect(connectServer({ home: dir, expected, start: async () => {}, timeoutMs: 80 })).rejects.toMatchObject({ code: 'timeout' });
    await expect(connectServer({ home: dir, expected, start: () => new Promise(() => {}), timeoutMs: 80 })).rejects.toMatchObject({ code: 'timeout' });
    expect(new ServerClientError('unavailable', 'x')).toBeInstanceOf(Error);
  });
});

describe('startup and identity', () => {
  it('waits for discovery after starting once and rejects a replaced instance', async () => {
    const dir = home();
    const container = createContainer({ home: dir, schemaVersion: 's', appVersion: 'v' });
    const server = await startServer(container);
    const info = {
      port: server.port,
      token: server.token,
      pid: process.pid,
      startedAt: new Date().toISOString(),
      instanceId: container.health.instanceId,
      version: 'v',
      homeId: container.health.homeId,
    };
    let starts = 0;
    try {
      const client = await connectServer({
        home: dir,
        expected: container.health,
        timeoutMs: 2000,
        start: () => {
          starts++;
          writeDiscovery(dir, info);
        },
      });
      expect(starts).toBe(1);
      expect((await client.api.v1.health.$get()).status).toBe(200);
      writeDiscovery(dir, { ...info, instanceId: 'replaced' });
      await expect(connectServer({ home: dir, expected: container.health })).rejects.toMatchObject({ code: 'incompatible' });
      writeDiscovery(dir, { ...info, token: 'wrong' });
      await expect(connectServer({ home: dir, expected: container.health })).rejects.toMatchObject({ code: 'authentication' });
    } finally {
      await server.close();
    }
  });
  it('rejects a foreign home and reports startup errors', async () => {
    const dir = home();
    const expected = createContainer({ home: dir, schemaVersion: 's', appVersion: 'v' }).health;
    await expect(connectServer({ home: home(), expected })).rejects.toMatchObject({ code: 'incompatible' });
    await expect(
      connectServer({
        home: dir,
        expected,
        start: () => {
          throw new Error('failed');
        },
      })
    ).rejects.toMatchObject({ code: 'startup' });
  });
});
