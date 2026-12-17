import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createContainer } from '@acc/server/container';
import { stopServer, waitForServer } from '@acc/server/control';
import { runServer } from '@acc/server/lifecycle';
import { checkHandshake, connectServer, ServerClientError, tryConnectServer, type ServerHealth } from './index.js';

const identity = { schemaVersion: 'test-schema', appVersion: 'test-app' };
let home: string;
beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-server-client-'));
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

function boot(dir = home) {
  return runServer(createContainer({ home: dir, ...identity }), { home: dir, appVersion: 'test-app' });
}

async function codeOf(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
  } catch (error) {
    return error instanceof ServerClientError ? error.code : `other:${String(error)}`;
  }
  return undefined;
}

describe('connectServer', () => {
  it('raises not-running without a starter, and tryConnectServer resolves null', async () => {
    expect(await codeOf(connectServer({ home }))).toBe('not-running');
    expect(await tryConnectServer({ home })).toBeNull();
  });

  it('connects to a running server and returns a working typed client', async () => {
    const stopped = boot();
    await waitForServer(home);
    const connection = await connectServer({ home, appVersion: 'test-app' });
    expect(connection.started).toBe(false);
    expect(connection.health.apiVersion).toBe('1');
    const response = await connection.client.api.v1.health.$get();
    expect(response.ok).toBe(true);
    await stopServer(home);
    await stopped;
  });

  it('follows a restarted server on the next read and never replays a write', async () => {
    const first = boot();
    await waitForServer(home);
    const connection = await connectServer({ home, appVersion: 'test-app' });
    expect((await connection.client.api.v1.health.$get()).status).toBe(200);
    await stopServer(home);
    await first;
    // A write to the gone server fails and is not sent again.
    await expect(connection.client.api.v1.server.shutdown.$post()).rejects.toThrow();
    const second = boot();
    const restarted = await waitForServer(home);
    expect(restarted.info.token).not.toBe(connection.info.token);
    // The read reaches the new server with its new port and token.
    expect((await connection.client.api.v1.health.$get()).status).toBe(200);
    expect((await connection.client.api.v1.health.$get()).status).toBe(200);
    await stopServer(home);
    await second;
  });

  it('reports not-running when a read fails and no new server answers', async () => {
    const first = boot();
    await waitForServer(home);
    const connection = await connectServer({ home, appVersion: 'test-app' });
    await stopServer(home);
    await first;
    expect(await codeOf(connection.client.api.v1.health.$get())).toBe('not-running');
  });

  it('starts the server on demand and reports that it did', async () => {
    let starts = 0;
    let stopped: Promise<unknown> | undefined;
    const connection = await connectServer({
      home,
      pollMs: 20,
      start: () => {
        starts += 1;
        stopped = boot();
      },
    });
    expect(connection.started).toBe(true);
    expect(starts).toBe(1);
    expect((await connection.client.api.v1.health.$get()).ok).toBe(true);
    await stopServer(home);
    await stopped;
  });

  it('times out when the started server never answers', async () => {
    const began = Date.now();
    const code = await codeOf(connectServer({ home, start: () => undefined, startTimeoutMs: 300, pollMs: 20 }));
    expect(code).toBe('start-timeout');
    expect(Date.now() - began).toBeLessThan(5000);
  });

  it('wraps a failing starter as start-failed', async () => {
    const code = await codeOf(
      connectServer({
        home,
        start: () => {
          throw new Error('spawn failed');
        },
      })
    );
    expect(code).toBe('start-failed');
  });

  it('rejects a server whose app version differs from the install', async () => {
    const stopped = boot();
    await waitForServer(home);
    expect(await codeOf(connectServer({ home, appVersion: 'newer' }))).toBe('incompatible');
    expect(await codeOf(connectServer({ home, apiVersion: '2' }))).toBe('incompatible');
    await stopServer(home);
    await stopped;
  });

  it('treats a discovery file whose process is gone as not running', async () => {
    const stopped = boot();
    const running = await waitForServer(home);
    const probe = { isAlive: () => false, processStartedAt: () => undefined };
    expect(await codeOf(connectServer({ home, probe }))).toBe('not-running');
    expect(running.info.pid).toBeGreaterThan(0);
    await stopServer(home);
    await stopped;
  });

  it('keeps two ACC homes apart', async () => {
    const other = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-server-client-other-'));
    try {
      const stopped = boot();
      await waitForServer(home);
      expect(await codeOf(connectServer({ home: other }))).toBe('not-running');
      await stopServer(home);
      await stopped;
    } finally {
      fs.rmSync(other, { recursive: true, force: true });
    }
  });

  it('writes nothing to stdout or stderr', async () => {
    const out: unknown[] = [];
    const realOut = process.stdout.write.bind(process.stdout);
    const realErr = process.stderr.write.bind(process.stderr);
    process.stdout.write = ((chunk: unknown) => (out.push(chunk), true)) as typeof process.stdout.write;
    process.stderr.write = ((chunk: unknown) => (out.push(chunk), true)) as typeof process.stderr.write;
    try {
      await tryConnectServer({ home, start: () => undefined, startTimeoutMs: 100, pollMs: 20 });
    } finally {
      process.stdout.write = realOut;
      process.stderr.write = realErr;
    }
    expect(out).toEqual([]);
  });
});

describe('checkHandshake', () => {
  const health = (overrides: Partial<ServerHealth> = {}): ServerHealth => ({
    status: 'ok',
    apiVersion: '1',
    schemaVersion: 's',
    appVersion: 'a',
    instanceId: 'i',
    homeId: 'wrong',
    ...overrides,
  });

  it('rejects a server of another home', () => {
    expect(() => checkHandshake(health(), { home })).toThrow(/another ACC home/);
  });
});
