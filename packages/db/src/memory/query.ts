import type { AccDatabase } from '../client.js';
import { ftsQuery } from './text.js';
import { rankMemories, type MemoryHit } from './rank.js';
import { queryEmbedding, type HybridOptions } from './vector/search.js';
import { emptyUsage, memoryRecallSessions, memoryUsage, type MemorySessionUse, type MemoryUsage } from './usage.js';
import { getMemory, listRecalls, listSources, listVersions, memoryEntities, resolveMemoryId, toMemory } from './store.js';
import type {
  MemoryEntityRow,
  MemoryMethod,
  MemoryRecallRow,
  MemoryRow,
  MemoryScope,
  MemorySourceRow,
  MemoryStatus,
  MemoryType,
  MemoryVersionRow,
} from './types.js';

export interface MemoryFilter {
  /** Memories that came from this repo. */
  workspace?: string;
  /** Memories an agent working in this repo sees: global ones plus the ones of this repo (spec §8.1). */
  visibleIn?: string;
  scope?: MemoryScope;
  type?: MemoryType | MemoryType[];
  /** Defaults to `active` and `pending`. */
  status?: MemoryStatus | MemoryStatus[];
  method?: MemoryMethod;
  /** Target of a session the memory came from (`kiro`, `cursor`, ...). */
  tool?: string;
  pinned?: boolean;
  stale?: boolean;
  conflict?: boolean;
  /** Agent asked to delete this memory and a person has not answered. */
  deleteProposed?: boolean;
  /** Memories of imported sessions that belong to no registered repo (`unassigned`) are hidden unless this is set or `workspace` names them. */
  includeUnassigned?: boolean;
  since?: string;
  until?: string;
  /** Full-text query. */
  q?: string;
  sort?: 'updated' | 'created' | 'relevance';
  limit?: number;
  offset?: number;
}

/** Folder-less imports live under this origin workspace (see `import/write.ts`). */
const UNASSIGNED = 'unassigned';
const UNASSIGNED_HIDDEN = `(m.origin_workspace IS NULL OR m.origin_workspace <> '${UNASSIGNED}')`;

export const DEFAULT_STATUSES: MemoryStatus[] = ['active', 'pending'];

interface Where {
  sql: string;
  params: (string | number)[];
}

function list<T>(value: T | T[] | undefined): T[] {
  return value === undefined ? [] : Array.isArray(value) ? value : [value];
}

function buildWhere(filter: MemoryFilter): Where | null {
  const clauses: string[] = [];
  const params: (string | number)[] = [];
  const statuses = list(filter.status);
  const status = statuses.length ? statuses : DEFAULT_STATUSES;
  clauses.push(`m.status IN (${status.map(() => '?').join(', ')})`);
  params.push(...status);
  if (filter.workspace) {
    clauses.push('m.origin_workspace = ?');
    params.push(filter.workspace);
  } else if (!filter.includeUnassigned) {
    clauses.push(UNASSIGNED_HIDDEN);
  }
  if (filter.visibleIn) {
    clauses.push("(m.scope = 'global' OR m.origin_workspace = ?)");
    params.push(filter.visibleIn);
  }
  if (filter.scope) {
    clauses.push('m.scope = ?');
    params.push(filter.scope);
  }
  const types = list(filter.type);
  if (types.length) {
    clauses.push(`m.type IN (${types.map(() => '?').join(', ')})`);
    params.push(...types);
  }
  if (filter.method) {
    clauses.push('m.origin_method = ?');
    params.push(filter.method);
  }
  if (filter.tool) {
    clauses.push('EXISTS (SELECT 1 FROM memory_sources s JOIN agent_sessions a ON a.id = s.session_id WHERE s.memory_id = m.id AND a.target_id = ?)');
    params.push(filter.tool);
  }
  if (filter.pinned !== undefined) clauses.push(filter.pinned ? 'm.pinned = 1' : 'm.pinned = 0');
  if (filter.stale !== undefined) clauses.push(filter.stale ? 'm.stale = 1' : 'm.stale = 0');
  if (filter.conflict !== undefined) clauses.push(filter.conflict ? 'm.conflict = 1' : 'm.conflict = 0');
  if (filter.deleteProposed) clauses.push('m.delete_proposed_at IS NOT NULL');
  if (filter.since) {
    clauses.push('m.created_at >= ?');
    params.push(filter.since);
  }
  if (filter.until) {
    clauses.push('m.created_at <= ?');
    params.push(filter.until);
  }
  if (filter.q?.trim()) {
    const match = ftsQuery(filter.q);
    if (!match) return null;
    clauses.push('m.rowid IN (SELECT rowid FROM memory_fts WHERE memory_fts MATCH ?)');
    params.push(match);
  }
  return { sql: clauses.join(' AND '), params };
}

export interface MemoryList {
  rows: MemoryRow[];
  total: number;
}

/** Filtered list for the dashboard and `acc memory list`. Pinned memories come first, then the most recently changed. */
export function listMemories(db: AccDatabase, filter: MemoryFilter = {}): MemoryList {
  const where = buildWhere(filter);
  if (!where) return { rows: [], total: 0 };
  const limit = Math.max(1, Math.min(filter.limit ?? 50, 500));
  const offset = Math.max(0, filter.offset ?? 0);
  const total = (db.$sqlite.prepare(`SELECT COUNT(*) AS n FROM memories m WHERE ${where.sql}`).get(...where.params) as { n: number }).n;
  const order =
    filter.sort === 'created'
      ? 'm.created_at DESC'
      : filter.sort === 'relevance' && filter.q?.trim()
        ? 'm.updated_at DESC'
        : 'm.pinned DESC, m.updated_at DESC';
  const rows = db.$sqlite
    .prepare(`SELECT m.* FROM memories m WHERE ${where.sql} ORDER BY ${order}, m.id DESC LIMIT ? OFFSET ?`)
    .all(...where.params, limit, offset);
  return { rows: (rows as never[]).map(toMemory), total };
}

export interface MemoryCounts {
  all: number;
  active: number;
  pending: number;
  archived: number;
  superseded: number;
  forgotten: number;
  /** Pending, conflicting, stale or proposed for deletion: what needs a person to look. */
  review: number;
  /** Open pairs the LLM could not judge (spec §4.4): both memories stay as they are until a person looks. */
  pairs: number;
}

export function memoryCounts(db: AccDatabase, workspace?: string, options: { includeUnassigned?: boolean } = {}): MemoryCounts {
  // Without a repo, memories of the `unassigned` bucket stay out of the counts unless asked for.
  const hide = !workspace && !options.includeUnassigned;
  const notUnassigned = `(origin_workspace IS NULL OR origin_workspace <> '${UNASSIGNED}')`;
  const rows = db.$sqlite
    .prepare(
      `SELECT status, COUNT(*) AS n FROM memories ${workspace ? "WHERE origin_workspace = ? OR scope = 'global'" : hide ? `WHERE ${notUnassigned}` : ''} GROUP BY status`
    )
    .all(...(workspace ? [workspace] : [])) as { status: string; n: number }[];
  const by = Object.fromEntries(rows.map((row) => [row.status, row.n])) as Record<string, number>;
  const review = (
    db.$sqlite
      .prepare(
        `SELECT COUNT(*) AS n FROM memories WHERE status IN ('active', 'pending') AND (status = 'pending' OR conflict = 1 OR stale = 1 OR delete_proposed_at IS NOT NULL)${
          workspace ? " AND (origin_workspace = ? OR scope = 'global')" : hide ? ` AND ${notUnassigned}` : ''
        }`
      )
      .get(...(workspace ? [workspace] : [])) as { n: number }
  ).n;
  const pairs = (
    db.$sqlite
      .prepare(
        `SELECT COUNT(*) AS n FROM memory_conflicts c JOIN memories a ON a.id = c.new_id JOIN memories b ON b.id = c.old_id
          WHERE c.status = 'open' AND c.kind = 'review' AND a.status IN ('active', 'pending') AND b.status IN ('active', 'pending')${
            workspace ? " AND (a.origin_workspace = ? OR a.scope = 'global')" : ''
          }`
      )
      .get(...(workspace ? [workspace] : [])) as { n: number }
  ).n;
  const get = (key: string) => by[key] ?? 0;
  return {
    all: get('active') + get('pending'),
    active: get('active'),
    pending: get('pending'),
    archived: get('archived'),
    superseded: get('superseded'),
    forgotten: get('forgotten'),
    review,
    pairs,
  };
}

/** Repos that have memories, with their counts. Feeds the repo filter. */
export function memoryWorkspaces(db: AccDatabase): { workspace: string | null; count: number }[] {
  return (
    db.$sqlite
      .prepare(
        "SELECT origin_workspace AS workspace, COUNT(*) AS count FROM memories WHERE status IN ('active', 'pending') GROUP BY origin_workspace ORDER BY count DESC"
      )
      .all() as { workspace: string | null; count: number }[]
  ).map((row) => ({ workspace: row.workspace, count: row.count }));
}

/* ------------------------------------------------------------------ search */

export interface SearchOptions {
  query: string;
  /** Repo the caller works in. Narrows to global + this repo, and ranks this repo first. */
  workspace?: string;
  type?: MemoryType;
  status?: MemoryStatus[];
  limit?: number;
  /** Embedding of `query`: ranks hybrid. */
  queryVector?: Float32Array | null;
}

/**
 * Full-text search ranked like the session-start block (see `rank.ts`): BM25 first, then same repo, entity match, confidence,
 * strength, type and recency; pending memories discounted and flagged `unconfirmed`. Forgotten memories are not indexed.
 */
export function searchMemories(db: AccDatabase, options: SearchOptions): MemoryHit[] {
  return rankMemories(db, {
    query: options.query,
    workspace: options.workspace,
    type: options.type,
    status: options.status,
    limit: options.limit,
    queryVector: options.queryVector,
  });
}

/** `searchMemories` with the query embedded first (hybrid ranking). Falls back to BM25 when vectors are unavailable. */
export async function searchMemoriesHybrid(db: AccDatabase, options: SearchOptions, hybrid: HybridOptions): Promise<MemoryHit[]> {
  const queryVector = await queryEmbedding(db, options.query, hybrid);
  return searchMemories(db, { ...options, queryVector });
}

/* ------------------------------------------------------------------ detail */

export interface MemoryDetail {
  memory: MemoryRow;
  versions: MemoryVersionRow[];
  sources: MemorySourceRow[];
  entities: MemoryEntityRow[];
  recalls: MemoryRecallRow[];
  recallCount: number;
  /** How often, when last, to how many sessions and by which path agents were handed it. */
  usage: MemoryUsage;
  /** Distinct sessions that were handed it, newest first. */
  recallSessions: MemorySessionUse[];
  /** Other memories that share an entity or read alike. */
  related: MemoryRow[];
  supersededByMemory: MemoryRow | null;
}

export function getMemoryDetail(db: AccDatabase, idOrPrefix: string): MemoryDetail | null {
  let id: string;
  try {
    id = resolveMemoryId(db, idOrPrefix);
  } catch {
    return null;
  }
  const memory = getMemory(db, id);
  if (!memory) return null;
  const entities = memoryEntities(db, id);
  const byEntity = entities.length
    ? (db.$sqlite
        .prepare(
          `SELECT m.* FROM memory_entity_links l JOIN memories m ON m.id = l.memory_id
            WHERE l.entity_id IN (${entities.map(() => '?').join(', ')}) AND l.memory_id != ? AND m.status IN ('active', 'pending') GROUP BY m.id ORDER BY COUNT(*) DESC, m.updated_at DESC LIMIT 5`
        )
        .all(...entities.map((entity) => entity.id), id) as never[])
    : [];
  const related = new Map<string, MemoryRow>();
  for (const row of byEntity) {
    const item = toMemory(row);
    related.set(item.id, item);
  }
  if (related.size < 5 && memory.status !== 'forgotten') {
    for (const hit of searchMemories(db, { query: memory.text, limit: 8 })) {
      if (hit.memory.id !== id && related.size < 5) related.set(hit.memory.id, hit.memory);
    }
  }
  const recallCount = (db.$sqlite.prepare('SELECT COUNT(*) AS n FROM memory_recalls WHERE memory_id = ?').get(id) as { n: number }).n;
  return {
    memory,
    versions: listVersions(db, id),
    sources: listSources(db, id),
    entities,
    recalls: listRecalls(db, id, 50),
    recallCount,
    usage: memoryUsage(db, [id]).get(id) ?? emptyUsage(id),
    recallSessions: memoryRecallSessions(db, id),
    related: [...related.values()],
    supersededByMemory: memory.supersededBy ? getMemory(db, memory.supersededBy) : null,
  };
}

/* ------------------------------------------------------------------ recall log */

export interface RecallLogRow {
  id: number;
  memoryId: string;
  text: string;
  type: MemoryType;
  workspace: string | null;
  sessionId: string | null;
  path: string;
  rank: number | null;
  score: number | null;
  createdAt: string;
}

/** Latest recalls across all memories (spec §6.4): which memory went into which session, when and by which path. */
export function listRecentRecalls(db: AccDatabase, options: { limit?: number; workspace?: string; sessionId?: string } = {}): RecallLogRow[] {
  const clauses: string[] = [];
  const params: (string | number)[] = [];
  if (options.workspace) {
    clauses.push("(m.scope = 'global' OR m.origin_workspace = ?)");
    params.push(options.workspace);
  }
  if (options.sessionId) {
    clauses.push('r.session_id = ?');
    params.push(options.sessionId);
  }
  const rows = db.$sqlite
    .prepare(
      `SELECT r.id, r.memory_id, m.text, m.type, m.origin_workspace, r.session_id, r.path, r.rank, r.score, r.created_at
         FROM memory_recalls r JOIN memories m ON m.id = r.memory_id ${clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''}
        ORDER BY r.created_at DESC, r.id DESC LIMIT ?`
    )
    .all(...params, Math.max(1, Math.min(options.limit ?? 100, 500))) as {
    id: number;
    memory_id: string;
    text: string;
    type: string;
    origin_workspace: string | null;
    session_id: string | null;
    path: string;
    rank: number | null;
    score: number | null;
    created_at: string;
  }[];
  return rows.map((row) => ({
    id: row.id,
    memoryId: row.memory_id,
    text: row.text,
    type: row.type as MemoryType,
    workspace: row.origin_workspace,
    sessionId: row.session_id,
    path: row.path,
    rank: row.rank,
    score: row.score,
    createdAt: row.created_at,
  }));
}
