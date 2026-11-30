import type { AccDatabase } from '../client.js';
import { toMemory } from './store.js';
import type { MemoryRow } from './types.js';

/*
 * What agents did with each memory, from the recall log (`memory_recalls`): how often it was handed to a session, when last,
 * to how many distinct sessions, and by which path. A recall means the memory was put in front of the agent (session start,
 * first prompt, resume_context) or the agent asked for it (memory_search); it does not prove the agent acted on it.
 */

export type RecallPath = 'hook-start' | 'hook-prompt' | 'mcp-search' | 'resume_context';
export const RECALL_PATHS: readonly RecallPath[] = ['hook-start', 'hook-prompt', 'mcp-search', 'resume_context'];

export interface MemoryUsage {
  memoryId: string;
  /** Recall rows (one per time it was handed out). */
  total: number;
  lastAt: string | null;
  /** Distinct sessions that were handed it. Recalls without a session are not counted here. */
  sessions: number;
  byPath: Record<RecallPath, number>;
}

const emptyPaths = (): Record<RecallPath, number> => ({ 'hook-start': 0, 'hook-prompt': 0, 'mcp-search': 0, resume_context: 0 });

export const emptyUsage = (memoryId: string): MemoryUsage => ({ memoryId, total: 0, lastAt: null, sessions: 0, byPath: emptyPaths() });

/** Usage of the given memories (all of them when `ids` is omitted). A memory that was never recalled gets a zero row. */
export function memoryUsage(db: AccDatabase, ids?: string[]): Map<string, MemoryUsage> {
  const result = new Map<string, MemoryUsage>();
  const where = ids ? `WHERE memory_id IN (${ids.map(() => '?').join(', ') || "''"})` : '';
  const params = ids ?? [];
  for (const id of ids ?? []) result.set(id, emptyUsage(id));
  const perPath = db.$sqlite
    .prepare(`SELECT memory_id, path, COUNT(*) AS n, MAX(created_at) AS last FROM memory_recalls ${where} GROUP BY memory_id, path`)
    .all(...params) as { memory_id: string; path: string; n: number; last: string }[];
  for (const row of perPath) {
    const usage = result.get(row.memory_id) ?? emptyUsage(row.memory_id);
    result.set(row.memory_id, usage);
    usage.total += row.n;
    if (!usage.lastAt || row.last > usage.lastAt) usage.lastAt = row.last;
    if ((RECALL_PATHS as readonly string[]).includes(row.path)) usage.byPath[row.path as RecallPath] += row.n;
  }
  const sessions = db.$sqlite
    .prepare(
      `SELECT memory_id, COUNT(DISTINCT session_id) AS n FROM memory_recalls ${where ? `${where} AND` : 'WHERE'} session_id IS NOT NULL GROUP BY memory_id`
    )
    .all(...params) as { memory_id: string; n: number }[];
  for (const row of sessions) {
    const usage = result.get(row.memory_id);
    if (usage) usage.sessions = row.n;
  }
  return result;
}

export interface MemorySessionUse {
  sessionId: string;
  count: number;
  lastAt: string;
  paths: RecallPath[];
}

/** The distinct sessions a memory was handed to, newest first. */
export function memoryRecallSessions(db: AccDatabase, memoryId: string, limit = 20): MemorySessionUse[] {
  const rows = db.$sqlite
    .prepare(
      `SELECT session_id, COUNT(*) AS n, MAX(created_at) AS last, GROUP_CONCAT(DISTINCT path) AS paths FROM memory_recalls
        WHERE memory_id = ? AND session_id IS NOT NULL GROUP BY session_id ORDER BY last DESC LIMIT ?`
    )
    .all(memoryId, Math.max(1, Math.min(limit, 200))) as { session_id: string; n: number; last: string; paths: string }[];
  return rows.map((row) => ({
    sessionId: row.session_id,
    count: row.n,
    lastAt: row.last,
    paths: row.paths.split(',').filter((path): path is RecallPath => (RECALL_PATHS as readonly string[]).includes(path)),
  }));
}

export interface UsedByAgentsRow {
  memory: MemoryRow;
  usage: MemoryUsage;
}

/**
 * Active memories visible in a repo (its own and the global ones) with their usage. `neverRecalled` holds the candidates to
 * archive (nothing is archived automatically); `recalled` is sorted by recall count, most first.
 */
export function usedByAgents(
  db: AccDatabase,
  options: { workspace?: string; limit?: number } = {}
): { recalled: UsedByAgentsRow[]; neverRecalled: UsedByAgentsRow[] } {
  const clauses = ["m.status = 'active'"];
  const params: string[] = [];
  if (options.workspace) {
    clauses.push("(m.scope = 'global' OR m.origin_workspace = ?)");
    params.push(options.workspace);
  }
  const rows = db.$sqlite
    .prepare(`SELECT m.* FROM memories m WHERE ${clauses.join(' AND ')} ORDER BY m.updated_at DESC`)
    .all(...params) as unknown as Parameters<typeof toMemory>[0][];
  const usage = memoryUsage(db);
  const all = rows.map((row) => {
    const memory = toMemory(row);
    return { memory, usage: usage.get(memory.id) ?? emptyUsage(memory.id) };
  });
  const limit = Math.max(1, Math.min(options.limit ?? 50, 500));
  return {
    recalled: all
      .filter((row) => row.usage.total > 0)
      .sort((a, b) => b.usage.total - a.usage.total || (b.usage.lastAt ?? '').localeCompare(a.usage.lastAt ?? ''))
      .slice(0, limit),
    neverRecalled: all.filter((row) => row.usage.total === 0).slice(0, limit),
  };
}
