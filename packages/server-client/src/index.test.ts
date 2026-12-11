import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createContainer } from '@acc/server/container';
import { writeDiscovery } from '@acc/server/discovery';
import { startServer } from '@acc/server/lifecycle';
import { connectServer, ServerClientError, startServerProcess } from './index.js';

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
  it('starts a detached process with the requested home and silenced output', async () => {
    const dir = home();
    const entry = path.join(dir, 'fixture.cjs');
    const result = path.join(dir, 'result.json');
    fs.writeFileSync(
      entry,
      `require('node:fs').writeFileSync(${JSON.stringify(result)}, JSON.stringify({ home: process.env.ACC_HOME, args: process.argv.slice(2) })); console.log('ignored');`
    );
    await startServerProcess(dir, entry);
    const deadline = Date.now() + 5000;
    while (!fs.existsSync(result) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 25));
    expect(JSON.parse(fs.readFileSync(result, 'utf8'))).toEqual({ home: dir, args: ['server', 'run'] });
  });

  it('rereads discovery when connecting after a server restart', async () => {
    const dir = home();
    const first = createContainer({ home: dir, schemaVersion: 's', appVersion: 'v' });
    const server1 = await startServer(first);
    const discovery = (server: typeof server1, container: typeof first) => ({
      port: server.port,
      token: server.token,
      pid: process.pid,
      startedAt: new Date().toISOString(),
      instanceId: container.health.instanceId,
      version: 'v',
      homeId: container.health.homeId,
    });
    writeDiscovery(dir, discovery(server1, first));
    expect((await (await connectServer({ home: dir, expected: first.health })).api.v1.health.$get()).status).toBe(200);
    await server1.close();
    const second = createContainer({ home: dir, schemaVersion: 's', appVersion: 'v' });
    const server2 = await startServer(second);
    try {
      writeDiscovery(dir, discovery(server2, second));
      expect((await (await connectServer({ home: dir, expected: first.health })).api.v1.health.$get()).status).toBe(200);
    } finally {
      await server2.close();
    }
  });
  it('automatically reconnects a read to a restarted server with a new credential', async () => {
    const dir = home();
    const first = createContainer({ home: dir, schemaVersion: 's', appVersion: 'v' });
    const server1 = await startServer(first);
    const info = (server: typeof server1, container: typeof first) => ({
      port: server.port,
      token: server.token,
      pid: process.pid,
      startedAt: new Date().toISOString(),
      instanceId: container.health.instanceId,
      version: 'v',
      homeId: container.health.homeId,
    });
    writeDiscovery(dir, info(server1, first));
    const client = await connectServer({ home: dir, expected: first.health });
    await server1.close();
    const second = createContainer({ home: dir, schemaVersion: 's', appVersion: 'v' });
    const server2 = await startServer(second);
    try {
      writeDiscovery(dir, info(server2, second));
      expect((await client.api.v1.health.$get()).status).toBe(200);
      expect((await client.api.v1.health.$get()).status).toBe(200);
    } finally {
      await server2.close();
    }
  });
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
