import type { AccDatabase } from '../client.js';
import { archiveMemory, getMemory, inTransaction, resolveMemoryId, restoreMemory } from './store.js';
import { MemoryError, type MemoryRow, type MemoryType } from './types.js';

/*
 * Promotion of a memory to an ACC rule or skill draft (docs/spec-memory.md §8.6, §13). A convention, decision or lesson that
 * was seen or recalled in at least three sessions is suggested in To review. Accepting writes a draft that is switched off
 * (the caller writes the file); the memory is linked to it and stays active. Only when the draft is switched on is the memory
 * archived so the same text is not loaded twice, and it comes back if the draft is switched off again. Nothing here enables anything.
 */

/** A memory has to show up in this many sessions before ACC suggests promoting it (spec §13). */
export const PROMOTE_MIN_SESSIONS = 3;
export const PROMOTABLE_TYPES: readonly MemoryType[] = ['convention', 'decision', 'lesson'];
export type PromotionKind = 'rule' | 'skill';

export interface PromotionSuggestion {
  memory: MemoryRow;
  /** Sessions the memory came from, was handed to, or was searched for in. */
  sessions: number;
  /** What ACC would draft by default: lessons read like skills, conventions and decisions like rules. */
  suggested: PromotionKind;
}

export interface PromotionRow {
  memoryId: string;
  status: 'promoted' | 'dismissed';
  kind: PromotionKind | null;
  artifactId: string | null;
  artifactPath: string | null;
  sessions: number | null;
  createdAt: string;
}

const SESSIONS_SQL = `
  (SELECT COUNT(*) FROM (
      SELECT session_id FROM memory_sources WHERE memory_id = m.id AND session_id IS NOT NULL
      UNION
      SELECT session_id FROM memory_recalls WHERE memory_id = m.id AND session_id IS NOT NULL
   ))
  + (SELECT COUNT(*) FROM memory_sources WHERE memory_id = m.id AND session_id IS NULL AND expired = 1)`;

/** In how many sessions a memory was seen: where it came from plus where it was recalled. An expired source still counts once. */
export function memorySessionCount(db: AccDatabase, id: string): number {
  return Number((db.$sqlite.prepare(`SELECT ${SESSIONS_SQL} AS n FROM memories m WHERE m.id = ?`).get(id) as { n: number } | undefined)?.n ?? 0);
}

function defaultKind(type: MemoryType): PromotionKind {
  return type === 'lesson' ? 'skill' : 'rule';
}

/** Active convention, decision and lesson memories seen in at least `PROMOTE_MIN_SESSIONS` sessions, not promoted or dismissed yet. Most seen first. */
export function listPromotionSuggestions(db: AccDatabase, options: { workspace?: string; limit?: number } = {}): PromotionSuggestion[] {
  const types = PROMOTABLE_TYPES.map(() => '?').join(', ');
  const rows = db.$sqlite
    .prepare(
      `SELECT m.id AS id, ${SESSIONS_SQL} AS sessions FROM memories m
        WHERE m.status = 'active' AND m.type IN (${types}) ${options.workspace ? "AND (m.origin_workspace = ? OR m.scope = 'global')" : ''}
          AND NOT EXISTS (SELECT 1 FROM memory_promotions p WHERE p.memory_id = m.id)
        ORDER BY sessions DESC, m.updated_at DESC`
    )
    .all(...PROMOTABLE_TYPES, ...(options.workspace ? [options.workspace] : [])) as { id: string; sessions: number }[];
  const out: PromotionSuggestion[] = [];
  for (const row of rows) {
    if (Number(row.sessions) < PROMOTE_MIN_SESSIONS) continue;
    const memory = getMemory(db, row.id);
    if (!memory || memory.conflict || memory.stale) continue;
    out.push({ memory, sessions: Number(row.sessions), suggested: defaultKind(memory.type) });
    if (out.length >= (options.limit ?? 50)) break;
  }
  return out;
}

export function getPromotion(db: AccDatabase, memoryId: string): PromotionRow | null {
  const row = db.$sqlite.prepare('SELECT * FROM memory_promotions WHERE memory_id = ?').get(memoryId) as
    | {
        memory_id: string;
        status: 'promoted' | 'dismissed';
        kind: PromotionKind | null;
        artifact_id: string | null;
        artifact_path: string | null;
        sessions: number | null;
        created_at: string;
      }
    | undefined;
  return row
    ? {
        memoryId: row.memory_id,
        status: row.status,
        kind: row.kind,
        artifactId: row.artifact_id,
        artifactPath: row.artifact_path,
        sessions: row.sessions,
        createdAt: row.created_at,
      }
    : null;
}

/** The rule or skill drafts memories were promoted to, newest first. */
export function listPromotions(db: AccDatabase, limit = 50): PromotionRow[] {
  const ids = db.$sqlite.prepare("SELECT memory_id FROM memory_promotions WHERE status = 'promoted' ORDER BY created_at DESC LIMIT ?").all(limit) as {
    memory_id: string;
  }[];
  return ids.map((row) => getPromotion(db, row.memory_id)!).filter(Boolean);
}

/** Throws unless the memory may be promoted now (same checks as the suggestion list, but without the 3-session bar: a person can promote earlier). */
export function assertPromotable(db: AccDatabase, memory: MemoryRow): void {
  if (getPromotion(db, memory.id)) throw new MemoryError('state', 'This memory was already promoted or dismissed.');
  if (!PROMOTABLE_TYPES.includes(memory.type)) throw new MemoryError('invalid', `Only ${PROMOTABLE_TYPES.join(', ')} memories can become a rule or a skill.`);
  if (memory.status !== 'active') throw new MemoryError('state', `This memory is ${memory.status}. Approve or restore it first.`);
}

/**
 * Record that a draft (switched off) was written for the memory and link them. The memory stays active: the draft does not
 * load anywhere yet. `setPromotionDraftOn` archives it once the draft is turned on.
 */
export function recordPromotion(
  db: AccDatabase,
  idOrPrefix: string,
  draft: { kind: PromotionKind; artifactId: string; artifactPath: string },
  now: number = Date.now()
): PromotionRow {
  const id = resolveMemoryId(db, idOrPrefix);
  return inTransaction(db, () => {
    const memory = getMemory(db, id);
    if (!memory) throw new MemoryError('not_found', `No memory ${id}.`);
    assertPromotable(db, memory);
    db.$sqlite
      .prepare(
        "INSERT INTO memory_promotions (memory_id, status, kind, artifact_id, artifact_path, sessions, created_at) VALUES (?, 'promoted', ?, ?, ?, ?, ?)"
      )
      .run(id, draft.kind, draft.artifactId, draft.artifactPath, memorySessionCount(db, id), new Date(now).toISOString());
    return getPromotion(db, id)!;
  });
}

/** "Not now": the memory is not suggested again. It stays what it was. */
export function dismissPromotion(db: AccDatabase, idOrPrefix: string, now: number = Date.now()): void {
  const id = resolveMemoryId(db, idOrPrefix);
  db.$sqlite
    .prepare(
      "INSERT OR IGNORE INTO memory_promotions (memory_id, status, kind, artifact_id, artifact_path, sessions, created_at) VALUES (?, 'dismissed', NULL, NULL, NULL, ?, ?)"
    )
    .run(id, memorySessionCount(db, id), new Date(now).toISOString());
}

/**
 * The linked draft was switched on or off (`on` is the resolved state). Acts only on a change from the last state seen:
 * turning on archives an active memory so the same text is not loaded twice; turning off restores it, but only when
 * this promotion archived it. A memory a person archived or restored by hand is left alone. Returns what was done.
 */
export function setPromotionDraftOn(db: AccDatabase, idOrPrefix: string, on: boolean, now: number = Date.now()): 'archived' | 'restored' | 'none' {
  const id = resolveMemoryId(db, idOrPrefix);
  return inTransaction(db, () => {
    const row = db.$sqlite.prepare("SELECT draft_on, archived_by_promotion FROM memory_promotions WHERE memory_id = ? AND status = 'promoted'").get(id) as
      { draft_on: number; archived_by_promotion: number } | undefined;
    if (!row || Boolean(row.draft_on) === on) return 'none';
    const memory = getMemory(db, id);
    let result: 'archived' | 'restored' | 'none' = 'none';
    let byPromotion = row.archived_by_promotion;
    if (on && memory?.status === 'active') {
      archiveMemory(db, id, { now, reason: 'promoted draft switched on' });
      byPromotion = 1;
      result = 'archived';
    } else if (!on && byPromotion) {
      if (memory?.status === 'archived') {
        restoreMemory(db, id, { now });
        result = 'restored';
      }
      byPromotion = 0;
    }
    db.$sqlite.prepare('UPDATE memory_promotions SET draft_on = ?, archived_by_promotion = ? WHERE memory_id = ?').run(on ? 1 : 0, byPromotion, id);
    return result;
  });
}

/** Promoted drafts with the rule or skill id they point at, for the caller that knows whether each one is on. */
export function listPromotedDrafts(db: AccDatabase): { memoryId: string; kind: PromotionKind; artifactId: string }[] {
  return (
    db.$sqlite.prepare("SELECT memory_id, kind, artifact_id FROM memory_promotions WHERE status = 'promoted' AND artifact_id IS NOT NULL").all() as {
      memory_id: string;
      kind: PromotionKind;
      artifact_id: string;
    }[]
  ).map((row) => ({ memoryId: row.memory_id, kind: row.kind, artifactId: row.artifact_id }));
}
