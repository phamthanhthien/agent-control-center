import { closeSync, mkdirSync, openSync, readFileSync, rmSync, statSync, writeSync } from 'node:fs';
import path from 'node:path';

/** Only one extraction process runs at a time (spec §4.3). The lock is a file; a crashed run leaves one that expires. */
export const EXTRACT_LOCK = 'memory-extract.run';
export const LOCK_STALE_MS = 15 * 60_000;

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function lockHeld(file: string, now: number): boolean {
  try {
    const age = now - statSync(file).mtimeMs;
    if (age >= LOCK_STALE_MS) return false;
    const pid = Number(readFileSync(file, 'utf8').split('\n')[0]);
    return Number.isFinite(pid) && pid > 0 ? alive(pid) : true;
  } catch {
    return false;
  }
}

/** Run `fn` when no other extraction is running; otherwise return `null` without waiting. */
export function withExtractLock<T>(accHome: string, fn: () => T, now: number = Date.now()): T | null {
  return withFileLock(accHome, EXTRACT_LOCK, fn, now);
}

/** Name of the lock file of the automatic review pass (`acc memory review --auto`). */
export const REVIEW_LOCK = 'memory-review.run';

/** Run `fn` when no other automatic review pass is running; otherwise return `null` without waiting. */
export function withReviewLock<T>(accHome: string, fn: () => T, now: number = Date.now()): T | null {
  return withFileLock(accHome, REVIEW_LOCK, fn, now);
}

/** True while an automatic review pass holds its lock. */
export function reviewRunning(accHome: string, now: number = Date.now()): boolean {
  return lockHeld(path.join(accHome, REVIEW_LOCK), now);
}

function withFileLock<T>(accHome: string, name: string, fn: () => T, now: number): T | null {
  const file = path.join(accHome, name);
  mkdirSync(accHome, { recursive: true, mode: 0o700 });
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const fd = openSync(file, 'wx');
      writeSync(fd, `${process.pid}\n${new Date(now).toISOString()}\n`);
      closeSync(fd);
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') return null;
      if (lockHeld(file, now)) return null;
      rmSync(file, { force: true });
      if (attempt === 1) return null;
    }
  }
  try {
    return fn();
  } finally {
    rmSync(file, { force: true });
  }
}

/** True while an extraction process holds the lock. */
export function extractRunning(accHome: string, now: number = Date.now()): boolean {
  return lockHeld(path.join(accHome, EXTRACT_LOCK), now);
}

/** Name of the lock file of the background embedding job (`acc memory embed`). */
export const EMBED_LOCK = 'memory-embed.run';

export function embedRunning(accHome: string, now: number = Date.now()): boolean {
  return lockHeld(path.join(accHome, EMBED_LOCK), now);
}

/** Run an async `fn` when no other embedding job runs; otherwise return `null` without waiting. */
export async function withEmbedLock<T>(accHome: string, fn: () => Promise<T>, now: number = Date.now()): Promise<T | null> {
  const file = path.join(accHome, EMBED_LOCK);
  mkdirSync(accHome, { recursive: true, mode: 0o700 });
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const fd = openSync(file, 'wx');
      writeSync(fd, `${process.pid}\n${new Date(now).toISOString()}\n`);
      closeSync(fd);
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') return null;
      if (lockHeld(file, now)) return null;
      rmSync(file, { force: true });
      if (attempt === 1) return null;
    }
  }
  try {
    return await fn();
  } finally {
    rmSync(file, { force: true });
  }
}
