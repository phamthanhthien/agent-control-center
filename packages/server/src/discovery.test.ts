import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createLocalServerClient } from './client.js';
import { createContainer, homeIdFor } from './container.js';
import {
  acquireServerLock,
  discoveryPath,
  lockPath,
  readDiscovery,
  removeDiscovery,
  ServerLockedError,
  writeDiscovery,
  type DiscoveryInfo,
  type LockProbe,
} from './discovery.js';
import { startServer } from './lifecycle.js';

const homes: string[] = [];
function tempHome(): string {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'acc-discovery-'));
  homes.push(home);
  return home;
}
afterEach(() => {
  for (const home of homes.splice(0)) fs.rmSync(home, { recursive: true, force: true });
});

function info(home: string, overrides: Partial<DiscoveryInfo> = {}): DiscoveryInfo {
  return {
    port: 4567,
    pid: process.pid,
    startedAt: '2026-01-01T00:00:00.000Z',
    instanceId: 'instance-1',
    version: '1.0.0',
    token: 'secret-token',
    homeId: homeIdFor(home),
    ...overrides,
  };
}

describe('server discovery file', () => {
  it('writes atomically, leaves no temp files, and round-trips', () => {
    const home = tempHome();
    writeDiscovery(home, info(home));
    writeDiscovery(home, info(home, { port: 4568 }));
    expect(readDiscovery(home)?.port).toBe(4568);
    expect(fs.readdirSync(home)).toEqual(['server.json']);
    if (process.platform !== 'win32') expect(fs.statSync(discoveryPath(home)).mode & 0o777).toBe(0o600);
  });

  it('creates the home directory and cleans up when the restriction hook throws', () => {
    const home = path.join(tempHome(), 'nested');
    expect(() =>
      writeDiscovery(home, info(home), () => {
        throw new Error('acl failed');
      })
    ).toThrow('acl failed');
    expect(fs.readdirSync(home)).toEqual([]);
    expect(readDiscovery(home)).toBeNull();
  });

  it('ignores missing, malformed, incomplete and foreign-home files', () => {
    const home = tempHome();
    expect(readDiscovery(home)).toBeNull();
    fs.writeFileSync(discoveryPath(home), 'not json');
    expect(readDiscovery(home)).toBeNull();
    fs.writeFileSync(discoveryPath(home), JSON.stringify({ ...info(home), token: '' }));
    expect(readDiscovery(home)).toBeNull();
    fs.writeFileSync(discoveryPath(home), JSON.stringify({ ...info(home), port: 70000 }));
    expect(readDiscovery(home)).toBeNull();
    fs.writeFileSync(discoveryPath(home), JSON.stringify(info(home, { homeId: 'other' })));
    expect(readDiscovery(home)).toBeNull();
  });

  it('removes the file only for the owning instance', () => {
    const home = tempHome();
    writeDiscovery(home, info(home));
    expect(removeDiscovery(home, 'someone-else')).toBe(false);
    expect(readDiscovery(home)).not.toBeNull();
    expect(removeDiscovery(home, 'instance-1')).toBe(true);
    expect(readDiscovery(home)).toBeNull();
  });

  it('keeps two homes isolated: neither discovers nor authenticates to the other', async () => {
    const homeA = tempHome();
    const homeB = tempHome();
    const servers = await Promise.all(
      [homeA, homeB].map(async (home) => {
        const container = createContainer({ home, schemaVersion: 's', appVersion: 'v' });
        const server = await startServer(container);
        writeDiscovery(home, info(home, { port: server.port, token: server.token, instanceId: container.health.instanceId }));
        return server;
      })
    );
    try {
      const a = readDiscovery(homeA)!;
      const b = readDiscovery(homeB)!;
      expect(a.token).not.toBe(b.token);
      expect(a.port).not.toBe(b.port);
      // A's discovery file copied into B's home is rejected because it names another home.
      fs.copyFileSync(discoveryPath(homeA), discoveryPath(homeB));
      expect(readDiscovery(homeB)).toBeNull();
      // A's token does not authenticate to B's server.
      const crossed = createLocalServerClient(`http://127.0.0.1:${b.port}`, a.token);
      expect((await crossed.api.v1.health.$get()).status).toBe(401);
      const own = createLocalServerClient(`http://127.0.0.1:${a.port}`, a.token);
      expect((await own.api.v1.health.$get()).status).toBe(200);
    } finally {
      await Promise.all(servers.map((server) => server.close()));
    }
  });
});

describe('server lock', () => {
  const alive = (startedAt: number | undefined): LockProbe => ({ isAlive: () => true, processStartedAt: () => startedAt });
  const dead: LockProbe = { isAlive: () => false, processStartedAt: () => undefined };

  function writeForeignLock(home: string, overrides: Record<string, unknown> = {}) {
    fs.writeFileSync(lockPath(home), JSON.stringify({ pid: 999999, processStartedAt: 1_000_000, acquiredAt: 'x', nonce: 'foreign', ...overrides }));
  }

  it('is exclusive for a live holder and released by its owner', () => {
    const home = tempHome();
    const first = acquireServerLock(home);
    expect(() => acquireServerLock(home)).toThrow(ServerLockedError);
    first.release();
    expect(fs.existsSync(lockPath(home))).toBe(false);
    acquireServerLock(home).release();
  });

  it('recovers a lock whose process is gone', () => {
    const home = tempHome();
    writeForeignLock(home);
    const lock = acquireServerLock(home, dead);
    expect(JSON.parse(fs.readFileSync(lockPath(home), 'utf8')).pid).toBe(process.pid);
    lock.release();
  });

  it('recovers a lock whose pid was reused by a process with a different start time', () => {
    const home = tempHome();
    writeForeignLock(home);
    acquireServerLock(home, alive(1_000_000 + 60_000)).release();
  });

  it('keeps a lock whose live holder matches the recorded start time or cannot be measured', () => {
    const home = tempHome();
    writeForeignLock(home);
    expect(() => acquireServerLock(home, alive(1_000_000 + 1000))).toThrow(ServerLockedError);
    expect(() => acquireServerLock(home, alive(undefined))).toThrow(ServerLockedError);
  });

  it('treats a corrupt lock file as stale', () => {
    const home = tempHome();
    fs.writeFileSync(lockPath(home), 'garbage');
    acquireServerLock(home, alive(undefined)).release();
  });

  it('does not delete a lock that another owner now holds', () => {
    const home = tempHome();
    const lock = acquireServerLock(home);
    fs.writeFileSync(lockPath(home), JSON.stringify({ pid: 1, processStartedAt: 1, acquiredAt: 'x', nonce: 'other' }));
    lock.release();
    expect(fs.existsSync(lockPath(home))).toBe(true);
  });
});
