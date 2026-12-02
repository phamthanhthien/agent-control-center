import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase, type AccDatabase } from '../../client.js';
import { addMemory, getMemory } from '../index.js';
import { listOpenConflicts, pruneStaleConflicts } from './conflicts.js';

const NOW = Date.parse('2026-12-02T08:00:00.000Z');
let db: AccDatabase;

function memory(text: string, status: 'active' | 'pending' | 'archived' | 'superseded' = 'active'): string {
  const id = addMemory(db, { text, type: 'decision', scope: 'global', method: 'agent', status: status === 'pending' ? 'pending' : 'active' }).memory.id;
  if (status === 'archived' || status === 'superseded') db.$sqlite.prepare('UPDATE memories SET status = ? WHERE id = ?').run(status, id);
  return id;
}

function pair(newId: string, oldId: string, kind: 'contradiction' | 'replace' | 'review'): number {
  const result = db.$sqlite
    .prepare("INSERT INTO memory_conflicts (new_id, old_id, kind, status, reason, created_at) VALUES (?, ?, ?, 'open', 'test', '2026-12-01T00:00:00.000Z')")
    .run(newId, oldId, kind);
  db.$sqlite.prepare('UPDATE memories SET conflict = 1 WHERE id = ?').run(newId);
  return Number(result.lastInsertRowid);
}

const state = (id: number) =>
  db.$sqlite.prepare('SELECT status, verdict, resolved_at AS resolvedAt FROM memory_conflicts WHERE id = ?').get(id) as {
    status: string;
    verdict: string | null;
    resolvedAt: string | null;
  };

beforeEach(() => {
  db = openDatabase(path.join(mkdtempSync(path.join(tmpdir(), 'acc-prune-')), 'acc.db'));
});
afterEach(() => closeDatabase(db));

describe('pruneStaleConflicts', () => {
  function scenario() {
    const liveA = memory('Use pnpm for installs in this repo');
    const liveB = memory('Prefer pnpm workspaces for installs', 'pending');
    const gone = memory('Old note about yarn', 'archived');
    const replaced = memory('Old note about npm', 'superseded');
    return {
      live: pair(liveB, liveA, 'review'),
      reviewArchived: pair(liveA, gone, 'review'),
      reviewSuperseded: pair(replaced, liveA, 'review'),
      replaceStale: pair(liveB, replaced, 'replace'),
      replaceLive: pair(memory('Use pnpm 10', 'pending'), liveA, 'replace'),
      liveB,
    };
  }

  it('dry run counts and changes nothing', () => {
    const s = scenario();
    const result = pruneStaleConflicts(db, { dryRun: true, now: NOW });
    expect(result).toMatchObject({ dryRun: true, closed: { review: 2, replace: 1, contradiction: 0 }, total: 3, kept: 2 });
    for (const id of [s.live, s.reviewArchived, s.reviewSuperseded, s.replaceStale, s.replaceLive]) expect(state(id).status).toBe('open');
  });

  it('closes pairs with a memory that is no longer live and leaves live pairs alone', () => {
    const s = scenario();
    const result = pruneStaleConflicts(db, { now: NOW });
    expect(result.total).toBe(3);
    for (const id of [s.reviewArchived, s.reviewSuperseded, s.replaceStale])
      expect(state(id)).toEqual({ status: 'resolved', verdict: 'stale', resolvedAt: new Date(NOW).toISOString() });
    for (const id of [s.live, s.replaceLive]) expect(state(id).status).toBe('open');
    expect(
      listOpenConflicts(db)
        .map((item) => item.id)
        .sort()
    ).toEqual([s.live, s.replaceLive].sort());
    // The same call again finds nothing.
    expect(pruneStaleConflicts(db, { now: NOW })).toMatchObject({ total: 0, kept: 2 });
  });

  it('can be limited to one kind', () => {
    const s = scenario();
    expect(pruneStaleConflicts(db, { kinds: ['replace'], now: NOW })).toMatchObject({ closed: { replace: 1, review: 0 }, total: 1 });
    expect(state(s.replaceStale).status).toBe('resolved');
    expect(state(s.reviewArchived).status).toBe('open');
  });

  it('clears the conflict flag of a live newer memory that has no open pair left, and keeps the status', () => {
    const live = memory('Keep the changelog short', 'pending');
    const stale = memory('Changelog notes are long', 'archived');
    const still = memory('Another live note about the changelog');
    pair(live, stale, 'review');
    const other = memory('A second pending note', 'pending');
    pair(other, stale, 'review');
    pair(other, still, 'review');
    const result = pruneStaleConflicts(db, { now: NOW });
    expect(result).toMatchObject({ total: 2, unflagged: 1 });
    expect(getMemory(db, live)).toMatchObject({ status: 'pending', conflict: false });
    // `other` still has an open pair with a live memory, so it stays flagged.
    expect(getMemory(db, other)).toMatchObject({ status: 'pending', conflict: true });
  });

  it('treats a pair whose memory row is gone as stale', () => {
    const a = memory('Exists');
    const b = memory('Will be deleted');
    const id = pair(a, b, 'review');
    db.$sqlite.prepare('DELETE FROM memories WHERE id = ?').run(b);
    expect(pruneStaleConflicts(db, { now: NOW }).total).toBe(1);
    expect(state(id).status).toBe('resolved');
  });
});
