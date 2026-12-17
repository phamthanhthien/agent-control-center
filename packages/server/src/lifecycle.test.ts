import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createContainer } from './container.js';
import { serverStatus, stopServer, waitForServer } from './control.js';
import { discoveryPath, lockPath, readDiscovery } from './discovery.js';
import { nodeIndexFs, nodeIndexWatch } from './indexer/node-fs.js';
import { runServer, startServer } from './lifecycle.js';

const identity = { schemaVersion: 'test-schema', appVersion: 'test-app' };
let home: string;

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-lifecycle-'));
});
afterEach(() => {
  fs.rmSync(home, { recursive: true, force: true });
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('server lifecycle', () => {
  it('publishes discovery, reports status, stops through the authenticated endpoint and cleans up', async () => {
    const container = createContainer({ home, ...identity });
    let cleaned = false;
    const stopped = runServer(container, { home, appVersion: 'test-app', cleanup: () => (cleaned = true) });
    const running = await waitForServer(home);
    expect(running.info.instanceId).toBe(container.health.instanceId);
    expect(running.status).toMatchObject({ status: 'ok', pid: process.pid, homeId: container.health.homeId });
    expect(fs.existsSync(lockPath(home))).toBe(true);

    // Unauthenticated shutdown is refused and the server keeps running.
    const denied = await fetch(`http://127.0.0.1:${running.info.port}/api/v1/server/shutdown`, { method: 'POST' });
    expect(denied.status).toBe(401);
    expect((await serverStatus(home)).running).toBe(true);

    expect(await stopServer(home)).toBe(true);
    expect(await stopped).toBe('shutdown');
    expect(cleaned).toBe(true);
    expect(fs.existsSync(discoveryPath(home))).toBe(false);
    expect(fs.existsSync(lockPath(home))).toBe(false);
    expect(await serverStatus(home)).toEqual({ running: false, reason: 'not-started' });
    expect(await stopServer(home)).toBe(false);
  });

  it('shows the file index in /health and asks for a spool pass when a spool file appears', async () => {
    const spool = path.join(home, 'spool');
    fs.mkdirSync(spool);
    fs.writeFileSync(path.join(spool, 'first.jsonl'), '{}\n');
    let passes = 0;
    const emptyPass = {
      files: 0,
      events: 0,
      sessions: 0,
      duplicates: 0,
      malformed: 0,
      droppedUnregistered: 0,
      ignoredGhosts: 0,
      spoolOverflow: false,
      matchedMcpCalls: 0,
      pruned: null,
    };
    const stopped = runServer(createContainer({ home, ...identity }), {
      home,
      appVersion: 'test-app',
      // The long reconcile period proves the extra pass came from the index event, not the timer.
      reconcileMs: 600_000,
      ingest: () => {
        passes += 1;
        return emptyPass;
      },
      index: { roots: [{ id: 'spool', dir: spool }], fs: nodeIndexFs, watch: nodeIndexWatch, reconcileMs: 300, debounceMs: 20 },
    });
    const running = await waitForServer(home);
    const readHealth = async () => {
      const response = await fetch(`http://127.0.0.1:${running.info.port}/api/v1/health`, { headers: { authorization: `Bearer ${running.info.token}` } });
      return (await response.json()) as { index: { state: string; entries: number; roots: Array<{ id: string }> } | null };
    };
    for (let i = 0; i < 50 && (await readHealth()).index?.state !== 'ready'; i += 1) await sleep(50);
    expect(await readHealth()).toMatchObject({ index: { state: 'ready', entries: 1, roots: [{ id: 'spool' }] } });
    const before = passes;
    fs.writeFileSync(path.join(spool, 'second.jsonl'), '{}\n');
    for (let i = 0; i < 100 && passes === before; i += 1) await sleep(50);
    expect(passes).toBeGreaterThan(before);
    expect((await readHealth()).index?.entries).toBe(2);
    await stopServer(home);
    await stopped;
  });

  it('refuses a second server for the same home', async () => {
    const first = runServer(createContainer({ home, ...identity }), { home, appVersion: 'test-app' });
    await waitForServer(home);
    await expect(runServer(createContainer({ home, ...identity }), { home, appVersion: 'test-app' })).rejects.toThrow(/lock/);
    await stopServer(home);
    await first;
  });

  it('exits after the idle period and ignores status polls', async () => {
    // Give readiness polling time to observe the server even on a busy Windows runner.
    const stopped = runServer(createContainer({ home, ...identity }), { home, appVersion: 'test-app', idleExitMs: 3000 });
    await waitForServer(home);
    for (let i = 0; i < 35; i += 1) {
      await serverStatus(home);
      await sleep(100);
    }
    expect(await stopped).toBe('idle');
    expect(readDiscovery(home)).toBeNull();
  });

  it('treats a discovery file whose process is gone as stale', async () => {
    const running = await startServer(createContainer({ home, ...identity }));
    try {
      const container = createContainer({ home, ...identity });
      fs.writeFileSync(
        discoveryPath(home),
        JSON.stringify({
          port: running.port,
          pid: 99999999,
          startedAt: 'x',
          instanceId: container.health.instanceId,
          version: 'v',
          token: running.token,
          homeId: container.health.homeId,
        })
      );
      expect(await serverStatus(home, { isAlive: () => false, processStartedAt: () => undefined })).toEqual({ running: false, reason: 'stale' });
      // Same file, live pid, but the instance behind the port is a different server.
      expect(await serverStatus(home, { isAlive: () => true, processStartedAt: () => undefined })).toEqual({ running: false, reason: 'stale' });
    } finally {
      await running.close();
    }
  });
});
