import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/*
 * One hook call per agent event, even when the same ACC hook is registered twice. Kiro IDE runs every file in
 * `~/.kiro/hooks/` plus the repo's `.kiro/hooks/`, and Cursor merges user and project `hooks.json`, so a user-level and
 * a repo-level install both fire, about 50 ms apart, with the same payload. The first call claims a marker file named
 * after a hash of the call; the second finds it and writes nothing. Two calls with the same payload within the window
 * count as one: Kiro sends no tool call id, so two identical tool calls in the same 2 s are recorded once.
 */

/** Calls with the same payload closer than this are one event. */
export const DEDUPE_WINDOW_MS = 2000;
/** Markers older than this are removed now and then. */
const MARKER_TTL_MS = 60_000;

function markerDir(home: string): string {
  return path.join(home, 'dedupe');
}

/** Hash of what makes two hook calls the same event. */
export function callKey(target: string, native: string, raw: string): string {
  return createHash('sha1').update(`${target}\u0000${native}\u0000${raw}`).digest('hex').slice(0, 32);
}

/** True when this call is the first of its event and should be recorded. Never throws; on any error it records. */
export function claimCall(home: string, key: string, now: number = Date.now()): boolean {
  const dir = markerDir(home);
  const file = path.join(dir, key);
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    try {
      writeFileSync(file, String(now), { flag: 'wx', mode: 0o600 });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') return true;
      // A marker from an earlier, separate event with the same payload: take it over.
      const at = Number(readFileSync(file, 'utf8'));
      if (Number.isFinite(at) && Math.abs(now - at) < DEDUPE_WINDOW_MS) return false;
      writeFileSync(file, String(now), { mode: 0o600 });
    }
    if (Math.random() < 0.05) sweep(dir, now);
    return true;
  } catch {
    return true;
  }
}

function sweep(dir: string, now: number): void {
  try {
    for (const name of readdirSync(dir)) {
      const file = path.join(dir, name);
      try {
        if (now - statSync(file).mtimeMs > MARKER_TTL_MS) rmSync(file, { force: true });
      } catch {
        // Removed by another hook meanwhile.
      }
    }
  } catch {
    // Nothing to sweep.
  }
}
