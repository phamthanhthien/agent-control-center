import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { homeIdFor } from './container.js';

/** What a client needs to find and authenticate to the server of one ACC home. */
export interface DiscoveryInfo {
  port: number;
  pid: number;
  startedAt: string;
  instanceId: string;
  version: string;
  token: string;
  homeId: string;
}

export function discoveryPath(home: string): string {
  return path.join(path.resolve(home), 'server.json');
}

export function lockPath(home: string): string {
  return path.join(path.resolve(home), 'server.lock');
}

/**
 * Restrict a file to the current user. POSIX uses mode 0600 at creation. On Windows the file inherits the
 * ACL of the user profile; this additionally removes inherited entries with icacls (best effort).
 * Same-user processes can still read the file: this is not a defense against hostile same-user code.
 */
export function restrictToOwner(file: string): boolean {
  if (process.platform !== 'win32') return true;
  const user = process.env.USERNAME;
  if (!user) return false;
  try {
    execFileSync('icacls', [file, '/inheritance:r', '/grant:r', `${user}:F`], { stdio: 'ignore', windowsHide: true });
    return true;
  } catch {
    return false;
  }
}

/** Atomically write server.json: temp file in the same directory, owner-only, then rename. */
export function writeDiscovery(home: string, info: DiscoveryInfo, restrict: (file: string) => boolean = restrictToOwner): void {
  const target = discoveryPath(home);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const temp = `${target}.${process.pid}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temp, JSON.stringify(info), { mode: 0o600, flag: 'wx' });
    restrict(temp);
    fs.renameSync(temp, target);
  } catch (error) {
    fs.rmSync(temp, { force: true });
    throw error;
  }
}

function isInfo(value: unknown): value is DiscoveryInfo {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  const text = (key: string) => typeof v[key] === 'string' && (v[key] as string).length > 0;
  return (
    Number.isInteger(v.port) &&
    (v.port as number) > 0 &&
    (v.port as number) < 65536 &&
    Number.isInteger(v.pid) &&
    (v.pid as number) > 0 &&
    text('startedAt') &&
    text('instanceId') &&
    text('version') &&
    text('token') &&
    text('homeId')
  );
}

/** Read server.json for this home. Returns null when missing, malformed or written for another home. */
export function readDiscovery(home: string): DiscoveryInfo | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(discoveryPath(home), 'utf8'));
  } catch {
    return null;
  }
  if (!isInfo(parsed) || parsed.homeId !== homeIdFor(home)) return null;
  return parsed;
}

/** Remove server.json only when it still belongs to the given instance. */
export function removeDiscovery(home: string, instanceId: string): boolean {
  const current = readDiscovery(home);
  if (!current || current.instanceId !== instanceId) return false;
  fs.rmSync(discoveryPath(home), { force: true });
  return true;
}

interface LockRecord {
  pid: number;
  /** Start time of the owning process, epoch ms. */
  processStartedAt: number;
  acquiredAt: string;
  nonce: string;
}

export interface LockProbe {
  isAlive(pid: number): boolean;
  /** OS-reported start time of a process in epoch ms, or undefined when it cannot be determined. */
  processStartedAt(pid: number): number | undefined;
}

/** Tolerance when comparing the recorded start time with the OS-reported one (ps has 1 s resolution). */
const START_TIME_TOLERANCE_MS = 5000;

export const defaultLockProbe: LockProbe = {
  isAlive(pid) {
    try {
      process.kill(pid, 0);
      return true;
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === 'EPERM';
    }
  },
  processStartedAt(pid) {
    try {
      const output =
        process.platform === 'win32'
          ? execFileSync(
              'powershell.exe',
              ['-NoProfile', '-NonInteractive', '-Command', `(Get-Process -Id ${pid}).StartTime.ToUniversalTime().ToString('o')`],
              { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }
            )
          : execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], {
              encoding: 'utf8',
              stdio: ['ignore', 'pipe', 'ignore'],
              env: { ...process.env, LC_ALL: 'C' },
            });
      const time = Date.parse(output.trim());
      return Number.isNaN(time) ? undefined : time;
    } catch {
      return undefined;
    }
  },
};

export class ServerLockedError extends Error {
  constructor(readonly pid: number) {
    super(`Another ACC server (pid ${pid}) holds the lock for this home`);
    this.name = 'ServerLockedError';
  }
}

export interface ServerLock {
  release(): void;
}

function readLock(file: string): LockRecord | null {
  try {
    const v = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<LockRecord>;
    if (Number.isInteger(v.pid) && typeof v.processStartedAt === 'number' && typeof v.nonce === 'string') return v as LockRecord;
  } catch {
    // missing or unreadable: treated as stale below
  }
  return null;
}

/** The lock is live only when its pid is running and, if the OS can tell, started when the lock says. */
function holderIsLive(record: LockRecord, probe: LockProbe): boolean {
  if (!probe.isAlive(record.pid)) return false;
  const started = probe.processStartedAt(record.pid);
  return started === undefined || Math.abs(started - record.processStartedAt) <= START_TIME_TOLERANCE_MS;
}

/**
 * Acquire `<home>/server.lock` by exclusive create. A lock whose owner is gone, or whose pid was reused by a
 * process with a different start time, is recovered; a live owner raises ServerLockedError.
 */
export function acquireServerLock(home: string, probe: LockProbe = defaultLockProbe): ServerLock {
  const file = lockPath(home);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const record: LockRecord = {
    pid: process.pid,
    processStartedAt: Date.now() - process.uptime() * 1000,
    acquiredAt: new Date().toISOString(),
    nonce: randomUUID(),
  };
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      fs.writeFileSync(file, JSON.stringify(record), { flag: 'wx', mode: 0o600 });
      return {
        release() {
          if (readLock(file)?.nonce === record.nonce) fs.rmSync(file, { force: true });
        },
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
    const existing = readLock(file);
    if (existing && holderIsLive(existing, probe)) throw new ServerLockedError(existing.pid);
    // Stale: remove only if nobody replaced it since we read it.
    const again = readLock(file);
    if (!again || again.nonce === existing?.nonce) fs.rmSync(file, { force: true });
  }
  throw new Error('Could not acquire the server lock');
}
