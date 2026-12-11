import { existsSync, mkdirSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { AccDatabase } from '../../client.js';
import { inTransaction, purgeForgotten, reindexMemory, type PurgeResult } from '../store.js';
import { trimEndChars } from '@acc/core';

/*
 * What happens to memories with time: a fix or lesson fades with a one-year half-life, a decision,
 * convention or fact does not, a pinned one never does. A memory under 0.1 is archived, never deleted. A pending memory
 * nobody touched for 14 days is archived too. Memories that name a file or package that is gone are marked stale.
 */

export const PENDING_ARCHIVE_DAYS = 14;
/** Fixes and lessons: `strength = exp(-days / FADE_DAYS)` since the last time they were used or met again. */
export const FADE_DAYS = 365;
export const ARCHIVE_BELOW = 0.1;
const DAY = 86_400_000;
export const MAINTENANCE_STAMP = 'memory-maintenance.stamp';
const MAINTENANCE_EVERY_MS = 23 * 3_600_000;

export function strengthAfter(sinceMs: number, nowMs: number): number {
  const days = Math.max(0, (nowMs - sinceMs) / DAY);
  return Math.exp(-days / FADE_DAYS);
}

export interface MaintenanceResult {
  faded: number;
  archivedWeak: number;
  archivedPending: number;
  markedStale: number;
  purged: PurgeResult;
  ranAt: string;
}

function latestOf(...values: (string | null)[]): number {
  return Math.max(...values.map((value) => (value ? Date.parse(value) : 0)));
}

/** Fade `fix` and `lesson` memories and archive the ones that dropped under 0.1. */
export function decayMemories(db: AccDatabase, now: number = Date.now()): { faded: number; archived: number } {
  const at = new Date(now).toISOString();
  const rows = db.$sqlite
    .prepare(
      "SELECT id, strength, last_used_at, created_at, status FROM memories WHERE type IN ('fix', 'lesson') AND pinned = 0 AND status IN ('active', 'pending')"
    )
    .all() as { id: string; strength: number; last_used_at: string | null; created_at: string; status: string }[];
  let faded = 0;
  let archived = 0;
  inTransaction(db, () => {
    for (const row of rows) {
      const strength = Math.round(strengthAfter(latestOf(row.last_used_at, row.created_at), now) * 10_000) / 10_000;
      if (strength < ARCHIVE_BELOW) {
        db.$sqlite.prepare("UPDATE memories SET strength = ?, status = 'archived', updated_at = ? WHERE id = ?").run(strength, at, row.id);
        reindexMemory(db, row.id);
        archived += 1;
      } else if (Math.abs(strength - row.strength) >= 0.0001) {
        db.$sqlite.prepare('UPDATE memories SET strength = ? WHERE id = ?').run(strength, row.id);
        faded += 1;
      }
    }
  });
  return { faded, archived };
}

/** Pending memories untouched for 14 days are hidden (archived), not deleted. A recall counts as a touch. */
export function archiveStalePending(db: AccDatabase, now: number = Date.now()): number {
  const cutoff = now - PENDING_ARCHIVE_DAYS * DAY;
  const rows = db.$sqlite.prepare("SELECT id, created_at, updated_at, last_used_at FROM memories WHERE status = 'pending' AND pinned = 0").all() as {
    id: string;
    created_at: string;
    updated_at: string;
    last_used_at: string | null;
  }[];
  const at = new Date(now).toISOString();
  let count = 0;
  inTransaction(db, () => {
    for (const row of rows) {
      if (latestOf(row.created_at, row.updated_at, row.last_used_at) >= cutoff) continue;
      db.$sqlite.prepare("UPDATE memories SET status = 'archived', updated_at = ? WHERE id = ?").run(at, row.id);
      reindexMemory(db, row.id);
      count += 1;
    }
  });
  return count;
}

/* ------------------------------------------------------------------ stale */

/** Folders whose names are enough to treat `dir/…` as a path of the repo. */
const PATH_ROOTS = new Set([
  'src',
  'app',
  'apps',
  'packages',
  'lib',
  'libs',
  'docs',
  'scripts',
  'registry',
  'config',
  'test',
  'tests',
  'components',
  'pages',
  'public',
  '.github',
  '.kiro',
  '.cursor',
]);

const PATH_PATTERN = /(?<![\w@./:-])((?:\.?[\w-]+\/)+[\w.-]+)(?![\w/])/g;
const SOURCE_EXT = /\.(?:[cm]?[jt]sx?|json|ya?ml|md|mdx|css|scss|sql|sh|py|go|rs|java|kt|swift|toml|mjs|cjs|html|vue|svelte)$/i;

/** Relative file or folder paths a memory text names. Conservative: a `/` between plain words is not a path. */
export function pathsIn(text: string): string[] {
  const found = new Set<string>();
  for (const match of text.matchAll(PATH_PATTERN)) {
    const candidate = trimEndChars(match[1] ?? '', '.,;:)]');
    const first = candidate.split('/')[0] ?? '';
    if (candidate.includes('..') || candidate.startsWith('/') || /^https?:/.test(candidate)) continue;
    if (SOURCE_EXT.test(candidate) || PATH_ROOTS.has(first)) found.add(candidate);
  }
  return [...found].slice(0, 6);
}

/**
 * Active memories that name a file or folder no longer in the repo are marked stale and join the review queue (spec §4.4).
 * A person who confirmed one is not asked again until its text changes. A memory whose paths all exist again loses the mark.
 */
export function detectStale(db: AccDatabase, now: number = Date.now()): { marked: number; cleared: number } {
  const roots = new Map((db.$sqlite.prepare('SELECT id, path FROM workspaces').all() as { id: string; path: string }[]).map((row) => [row.id, row.path]));
  const rows = db.$sqlite
    .prepare(
      "SELECT id, text, origin_workspace, stale, updated_at, stale_ack_at FROM memories WHERE status = 'active' AND type != 'fix' AND origin_workspace IS NOT NULL"
    )
    .all() as { id: string; text: string; origin_workspace: string; stale: number; updated_at: string; stale_ack_at: string | null }[];
  const at = new Date(now).toISOString();
  let marked = 0;
  let cleared = 0;
  inTransaction(db, () => {
    for (const row of rows) {
      const root = roots.get(row.origin_workspace);
      if (!root || !existsSync(root)) continue;
      const paths = pathsIn(row.text);
      if (paths.length === 0) continue;
      const missing = paths.filter((relative) => !existsSync(path.join(root, ...relative.split('/'))));
      if (missing.length > 0 && row.stale === 0) {
        if (row.stale_ack_at && row.stale_ack_at >= row.updated_at) continue;
        db.$sqlite.prepare('UPDATE memories SET stale = 1, updated_at = ? WHERE id = ?').run(at, row.id);
        marked += 1;
      } else if (missing.length === 0 && row.stale === 1) {
        db.$sqlite.prepare('UPDATE memories SET stale = 0, updated_at = ? WHERE id = ?').run(at, row.id);
        cleared += 1;
      }
    }
  });
  return { marked, cleared };
}

/* ------------------------------------------------------------------ daily run */

/** Everything the daily pass does. Nothing in it calls an LLM or touches a repo. */
export function runMaintenance(db: AccDatabase, now: number = Date.now()): MaintenanceResult {
  const decay = decayMemories(db, now);
  const archivedPending = archiveStalePending(db, now);
  const stale = detectStale(db, now);
  const purged = purgeForgotten(db, now);
  return { faded: decay.faded, archivedWeak: decay.archived, archivedPending, markedStale: stale.marked, purged, ranAt: new Date(now).toISOString() };
}

/** True when the daily pass has not run for about a day. */
export function maintenanceDue(accHome: string, now: number = Date.now()): boolean {
  try {
    return now - statSync(path.join(accHome, MAINTENANCE_STAMP)).mtimeMs >= MAINTENANCE_EVERY_MS;
  } catch {
    return true;
  }
}

export function stampMaintenance(accHome: string, now: number = Date.now()): void {
  const file = path.join(accHome, MAINTENANCE_STAMP);
  mkdirSync(accHome, { recursive: true, mode: 0o700 });
  writeFileSync(file, `${new Date(now).toISOString()}\n`);
  const time = new Date(now);
  utimesSync(file, time, time);
}

/** Run the daily pass when it is due. Never throws. */
export function maintainIfDue(db: AccDatabase, accHome: string, now: number = Date.now()): MaintenanceResult | null {
  if (!maintenanceDue(accHome, now)) return null;
  try {
    const result = runMaintenance(db, now);
    stampMaintenance(accHome, now);
    return result;
  } catch {
    return null;
  }
}
