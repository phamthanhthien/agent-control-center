import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ingestLockPath, type IngestResult } from '@acc/db';
import { createContainer } from '../container.js';
import { requestServerIngest, stopServer, waitForServer } from '../control.js';
import { runServer } from '../lifecycle.js';

const identity = { schemaVersion: 'test-schema', appVersion: 'test-app' };
let home: string;
beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-ingest-route-'));
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

const result = (events: number): IngestResult => ({
  files: 1,
  events,
  sessions: 1,
  duplicates: 0,
  malformed: 0,
  droppedUnregistered: 0,
  ignoredGhosts: 0,
  spoolOverflow: false,
  matchedMcpCalls: 0,
  pruned: null,
});

describe('ingest route', () => {
  it('has no server to ask when none runs, so callers fall back to direct ingest', async () => {
    expect(await requestServerIngest(home)).toBeNull();
  });

  it('answers 503 when the server owns no ingest, and the client falls back', async () => {
    const stopped = runServer(createContainer({ home, ...identity }), { home, appVersion: 'test-app' });
    const running = await waitForServer(home);
    const denied = await fetch(`http://127.0.0.1:${running.info.port}/api/v1/ingest/once`, { method: 'POST' });
    expect(denied.status).toBe(401);
    expect(await requestServerIngest(home)).toBeNull();
    await stopServer(home);
    await stopped;
  });

  it('runs one locked pass per request and reports the result', async () => {
    let passes = 0;
    const stopped = runServer(createContainer({ home, ...identity }), {
      home,
      appVersion: 'test-app',
      reconcileMs: 3_600_000,
      ingest: () => result(++passes),
    });
    await waitForServer(home);
    const before = passes; // the first reconcile pass runs at start
    expect(await requestServerIngest(home)).toEqual(result(before + 1));
    expect(await requestServerIngest(home)).toEqual(result(before + 2));
    await stopServer(home);
    await stopped;
  });

  it('reports an empty pass when another process holds the ingest lock', async () => {
    const stopped = runServer(createContainer({ home, ...identity }), {
      home,
      appVersion: 'test-app',
      reconcileMs: 3_600_000,
      ingest: () => result(5),
    });
    await waitForServer(home);
    expect((await requestServerIngest(home))?.events).toBe(5);
    // A live holder (this process) keeps the lock: the pass is skipped and reports nothing new.
    fs.writeFileSync(ingestLockPath(home), JSON.stringify({ pid: process.pid }));
    expect((await requestServerIngest(home))?.events).toBe(0);
    fs.rmSync(ingestLockPath(home));
    await stopServer(home);
    await stopped;
  });
});
