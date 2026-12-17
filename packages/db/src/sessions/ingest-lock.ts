import fs from 'node:fs';
import path from 'node:path';

/** A holder older than this is treated as crashed even when its pid is reused. */
export const INGEST_LOCK_STALE_MS = 10 * 60_000;

export function ingestLockPath(home: string): string {
  return path.join(path.resolve(home), 'ingest.lock');
}

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function holderIsLive(file: string, now: number): boolean {
  try {
    const record = JSON.parse(fs.readFileSync(file, 'utf8')) as { pid?: unknown };
    const age = now - fs.statSync(file).mtimeMs;
    return typeof record.pid === 'number' && age < INGEST_LOCK_STALE_MS && pidAlive(record.pid);
  } catch {
    return false;
  }
}

/**
 * Advisory lock for one spool pass (`<home>/ingest.lock`, exclusive create). Returns the result of `run`, or
 * `{ ran: false }` when another live process holds the lock. Ingest itself stays idempotent, so this only avoids
 * two processes doing the same pass at once; a stale or unreadable lock file is replaced.
 */
export function withIngestLock<T>(home: string, run: () => T, now: () => number = Date.now): { ran: true; value: T } | { ran: false } {
  const file = ingestLockPath(home);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let acquired = false;
  for (let attempt = 0; attempt < 2 && !acquired; attempt++) {
    try {
      fs.writeFileSync(file, JSON.stringify({ pid: process.pid, at: new Date(now()).toISOString() }), { flag: 'wx', mode: 0o600 });
      acquired = true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      if (holderIsLive(file, now())) return { ran: false };
      fs.rmSync(file, { force: true });
    }
  }
  if (!acquired) return { ran: false };
  try {
    return { ran: true, value: run() };
  } finally {
    fs.rmSync(file, { force: true });
  }
}

/** `direct` (default): each process ingests itself. `server`: the local server owns ingest; callers ask it first. */
export function ingestModeOf(env: Record<string, string | undefined> = process.env): 'direct' | 'server' {
  return env.ACC_INGEST_MODE === 'server' ? 'server' : 'direct';
}
