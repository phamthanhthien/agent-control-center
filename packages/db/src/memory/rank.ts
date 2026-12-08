import { keptMemoryIds, matchEntities, type GraphEntity, type ProjectOnlySetting } from '@acc/core';
import type { AccDatabase } from '../client.js';
import { ftsQuery } from './text.js';
import { readProjectOnly } from '../registry/project-only.js';
import { toMemory } from './store.js';
import { nearestMemories, vecReady } from './vector/vec.js';
import type { MemoryRow, MemoryStatus, MemoryType } from './types.js';

/*
 * Ranking of memories for one repo. One ranker serves the session-start block, `memory_search`,
 * `acc memory search` and `resume_context`, so what an agent is handed and what it finds are the same list.
 *
 *   score = 0.35 search + 0.20 same repo + 0.15 entity match + 0.10 confidence + 0.10 strength + 0.05 type + 0.05 recency
 *   pinned first; pending x 0.7; a text that only names `<outside>/` paths x 0.6; archived, forgotten and superseded are never candidates.
 *
 * `search` is BM25 (FTS5) relative to the best hit. `entity match` is a memory linked to a package, module or file the query
 * names (the graph of §7; the project profile is built from the same entities).
 *
 * Hybrid (M5): when the caller passes the embedding of the query, memories close to it by cosine similarity join the candidates
 * and lift `search`: search = 1 - (1 - bm25) x (1 - 0.7 x vector), so a memory that matches by words keeps the score it had and
 * one that only matches by meaning scores up to 0.7 x 0.35. Without a query vector (extension or model missing, switch off, a
 * hook) the formula is exactly the BM25 one above.
 */

export const RANK_WEIGHTS = { search: 0.35, repo: 0.2, entity: 0.15, confidence: 0.1, strength: 0.1, type: 0.05, recency: 0.05 } as const;
export const PENDING_FACTOR = 0.7;
/**
 * A memory that names a file only as `<outside>/x` (a path outside the repo it was read in) says little and may belong to
 * another repo (docs: M2 report, quality notes), so it ranks below memories that name something a reader can find.
 */
export const OUTSIDE_PATH_FACTOR = 0.6;
const OUTSIDE_PATH = /<outside>\//;
const TYPE_WEIGHT: Record<MemoryType, number> = { decision: 1, convention: 1, fix: 0.9, lesson: 0.7, fact: 0.6 };
const RECENCY_HALF_DAYS = 30;
const FTS_CANDIDATES = 60;
const FILL_CANDIDATES = 120;
const VECTOR_CANDIDATES = 60;
/** At most this many vector-only candidates, and none further than `VECTOR_SPREAD` cosine below the best one: e5 scores unrelated text high. */
export const VECTOR_TOP = 5;
export const VECTOR_SPREAD = 0.04;
/** Weight of the vector term inside `search` (see the formula above). */
export const VECTOR_BLEND = 0.7;
/**
 * e5 cosine similarities sit in a narrow high band even for unrelated text. Below `VECTOR_MIN_COSINE` a memory is not a
 * candidate; the term scales linearly from `VECTOR_FLOOR_COSINE` (0) to 1 (1).
 */
export const VECTOR_MIN_COSINE = 0.82;
export const VECTOR_FLOOR_COSINE = 0.78;
const DAY = 86_400_000;

export interface RankOptions {
  /** Free text: the question, or repo + branch + goal + files for a session start. Empty ranks by priors only (needs `fill`). */
  query?: string;
  /** Repo the caller works in: only global memories and this repo's, this repo first. */
  workspace?: string;
  type?: MemoryType;
  /** Defaults to `active` and `pending`. */
  status?: MemoryStatus[];
  limit?: number;
  /**
   * Also consider memories that do not match the query (session start: nothing to search for yet, or little). Without it a memory
   * must match the query to be a candidate.
   */
  fill?: boolean;
  /** Embedding of `query` (see `queryEmbedding`). Absent: BM25 only. */
  queryVector?: Float32Array | null;
  /** Leave out code facts the project profile already prints (stack, commands, layout). */
  skipProfileFacts?: boolean;
  /** Project-only mode to rank with instead of the stored one (a preview). */
  projectOnly?: ProjectOnlySetting;
  now?: number;
}

export interface MemoryHit {
  memory: MemoryRow;
  /** 0 to 1: weighted parts above, times 0.7 when pending. Pinned memories sort first whatever the score. */
  score: number;
  rank: number;
  /** Cosine similarity to the query vector, when the ranking was hybrid and this memory has a vector. */
  cosine?: number;
  /** True for a memory nobody confirmed yet. Callers print it as "chưa xác nhận". */
  unconfirmed: boolean;
}

type Raw = Parameters<typeof toMemory>[0] & { bm?: number | null };

/** Facts the rule tier writes from the repo (`Stack of x:`, `Commands of x:`, `Layout of x:`): the profile already says them. */
export function isProfileFact(memory: MemoryRow): boolean {
  return memory.type === 'fact' && memory.originMethod === 'auto-rule';
}

function workspaceEntities(db: AccDatabase, workspace: string): GraphEntity[] {
  const rows = db.$sqlite.prepare('SELECT id, kind, name, workspace, meta_json FROM memory_entities WHERE workspace = ?').all(workspace) as {
    id: string;
    kind: string;
    name: string;
    workspace: string;
    meta_json: string | null;
  }[];
  return rows.map((row) => ({
    id: row.id,
    kind: row.kind as GraphEntity['kind'],
    name: row.name,
    workspace: row.workspace,
    meta: row.meta_json ? (JSON.parse(row.meta_json) as Record<string, unknown>) : undefined,
  }));
}

/** Ids of the memories linked to an entity the query names. */
function entityMemories(db: AccDatabase, workspace: string | undefined, query: string): Map<string, number> {
  const found = new Map<string, number>();
  if (!workspace || !query.trim()) return found;
  const entities = workspaceEntities(db, workspace);
  if (entities.length === 0) return found;
  const hits = matchEntities(query, { workspace, root: '', entities, edges: [] });
  if (hits.length === 0) return found;
  const rows = db.$sqlite
    .prepare(`SELECT memory_id, COUNT(*) AS n FROM memory_entity_links WHERE entity_id IN (${hits.map(() => '?').join(', ')}) GROUP BY memory_id`)
    .all(...hits) as { memory_id: string; n: number }[];
  for (const row of rows) found.set(row.memory_id, Math.min(1, row.n / 2));
  return found;
}

function recency(memory: MemoryRow, now: number): number {
  const touched = Math.max(Date.parse(memory.updatedAt) || 0, memory.lastUsedAt ? Date.parse(memory.lastUsedAt) || 0 : 0);
  const days = Math.max(0, (now - touched) / DAY);
  return 1 / (1 + days / RECENCY_HALF_DAYS);
}

/** Score of one candidate. Exported so tests and the dashboard can show the parts. */
export function scoreMemory(memory: MemoryRow, parts: { search: number; vector?: number; sameRepo: boolean; entity: number; now: number }): number {
  const search = 1 - (1 - parts.search) * (1 - VECTOR_BLEND * (parts.vector ?? 0));
  const base =
    RANK_WEIGHTS.search * search +
    RANK_WEIGHTS.repo * (parts.sameRepo ? 1 : 0) +
    RANK_WEIGHTS.entity * parts.entity +
    RANK_WEIGHTS.confidence * Math.min(1, memory.confidence) +
    RANK_WEIGHTS.strength * Math.min(1, memory.strength) +
    RANK_WEIGHTS.type * TYPE_WEIGHT[memory.type] +
    RANK_WEIGHTS.recency * recency(memory, parts.now);
  return base * (memory.status === 'pending' ? PENDING_FACTOR : 1) * (OUTSIDE_PATH.test(memory.text) ? OUTSIDE_PATH_FACTOR : 1);
}

export function rankMemories(db: AccDatabase, options: RankOptions): MemoryHit[] {
  const now = options.now ?? Date.now();
  const query = options.query ?? '';
  const match = query.trim() ? ftsQuery(query) : null;
  const queryVector = options.queryVector && vecReady(db) ? options.queryVector : null;
  if (!match && !queryVector && !options.fill) return [];
  const statuses = options.status?.length ? options.status : (['active', 'pending'] as MemoryStatus[]);
  const clauses = [`m.status IN (${statuses.map(() => '?').join(', ')})`];
  const params: (string | number)[] = [...statuses];
  if (options.workspace) {
    // Project-only mode: this repo's own memories, plus the global ones the owner kept.
    const setting = options.projectOnly ?? readProjectOnly(db, options.workspace);
    const kept = setting.on ? keptMemoryIds(setting) : [];
    if (setting.on) {
      clauses.push(`(m.origin_workspace = ?${kept.length ? ` OR (m.scope = 'global' AND m.id IN (${kept.map(() => '?').join(', ')}))` : ''})`);
      params.push(options.workspace, ...kept);
    } else {
      clauses.push("(m.scope = 'global' OR m.origin_workspace = ?)");
      params.push(options.workspace);
    }
  }
  if (options.type) {
    clauses.push('m.type = ?');
    params.push(options.type);
  }
  const where = clauses.join(' AND ');

  const candidates = new Map<string, { memory: MemoryRow; bm: number; cosine?: number }>();
  if (match) {
    const rows = db.$sqlite
      .prepare(
        `SELECT m.*, bm25(memory_fts, 1.0, 0.5) AS bm FROM memory_fts JOIN memories m ON m.rowid = memory_fts.rowid
          WHERE memory_fts MATCH ? AND ${where} ORDER BY bm LIMIT ?`
      )
      .all(match, ...params, FTS_CANDIDATES) as unknown as Raw[];
    for (const row of rows) candidates.set(row.id, { memory: toMemory(row), bm: Math.max(0, -(row.bm ?? 0)) });
  }
  if (queryVector) {
    const all = nearestMemories(db, queryVector, VECTOR_CANDIDATES);
    const top = all[0]?.cosine ?? 0;
    const near = all.filter((hit) => hit.cosine >= VECTOR_MIN_COSINE && hit.cosine >= top - VECTOR_SPREAD).slice(0, VECTOR_TOP);
    if (near.length > 0) {
      const rows = db.$sqlite
        .prepare(`SELECT m.* FROM memories m WHERE ${where} AND m.id IN (${near.map(() => '?').join(', ')})`)
        .all(...params, ...near.map((hit) => hit.memoryId)) as unknown as Raw[];
      const cosines = new Map(near.map((hit) => [hit.memoryId, hit.cosine]));
      for (const row of rows) {
        const known = candidates.get(row.id);
        if (known) known.cosine = cosines.get(row.id);
        else candidates.set(row.id, { memory: toMemory(row), bm: 0, cosine: cosines.get(row.id) });
      }
    }
  }
  if (options.fill) {
    // Priors only: the repo's own memories first, then global ones, pinned ahead of both.
    const rows = db.$sqlite
      .prepare(
        `SELECT m.* FROM memories m WHERE ${where}
          ORDER BY m.pinned DESC, ${options.workspace ? '(m.origin_workspace = ?) DESC,' : ''} m.updated_at DESC LIMIT ?`
      )
      .all(...params, ...(options.workspace ? [options.workspace] : []), FILL_CANDIDATES) as unknown as Raw[];
    for (const row of rows) if (!candidates.has(row.id)) candidates.set(row.id, { memory: toMemory(row), bm: 0 });
  }
  if (candidates.size === 0) return [];

  const best = Math.max(...[...candidates.values()].map((item) => item.bm), Number.EPSILON);
  const linked = entityMemories(db, options.workspace, query);
  const scored = [...candidates.values()]
    .filter((item) => !(options.skipProfileFacts && isProfileFact(item.memory)))
    .map((item) => {
      const score = scoreMemory(item.memory, {
        search: item.bm / best,
        vector: item.cosine === undefined ? 0 : Math.min(1, Math.max(0, (item.cosine - VECTOR_FLOOR_COSINE) / (1 - VECTOR_FLOOR_COSINE))),
        sameRepo: Boolean(options.workspace) && item.memory.originWorkspace === options.workspace,
        entity: linked.get(item.memory.id) ?? 0,
        now,
      });
      return { memory: item.memory, score, cosine: item.cosine };
    });
  scored.sort(
    (a, b) =>
      Number(b.memory.pinned) - Number(a.memory.pinned) ||
      b.score - a.score ||
      b.memory.updatedAt.localeCompare(a.memory.updatedAt) ||
      a.memory.id.localeCompare(b.memory.id)
  );
  const limit = Math.max(1, Math.min(options.limit ?? 8, 50));
  return scored.slice(0, limit).map((hit, index) => ({
    memory: hit.memory,
    score: Math.round(hit.score * 1000) / 1000,
    rank: index + 1,
    ...(hit.cosine === undefined ? {} : { cosine: Math.round(hit.cosine * 1000) / 1000 }),
    unconfirmed: hit.memory.status === 'pending',
  }));
}
