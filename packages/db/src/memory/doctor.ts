import type { AccDatabase } from '../client.js';
import { UNASSIGNED_WORKSPACE } from '../import/write.js';
import { listOpenConflicts } from './extract/conflicts.js';
import { llmUsage, pendingSessions, type LlmUsage } from './extract/pipeline.js';
import { listExtractRuns, type ExtractRunRow } from './extract/runs.js';
import { listPromotionSuggestions } from './promote.js';
import { memoryCounts, type MemoryCounts } from './query.js';
import { listMemorySettings } from './settings.js';
import { vectorStatus, type VectorStatus } from './vector/embed.js';

/** What `acc memory doctor` prints and Settings → Memory can show: counts, the queue, today's LLM calls and the last runs. */
export interface MemoryDoctor {
  counts: MemoryCounts;
  queue: {
    /** Sessions due for an extraction run now. */
    due: number;
    dueLlm: number;
    /** Unassigned sessions that wait for a repo, and the folders they ran in. */
    unassignedSessions: number;
    unassignedFolders: number;
    review: number;
    pairs: number;
    promotions: number;
    proposedDeletes: number;
  };
  llm: LlmUsage[];
  runs: { last: ExtractRunRow[]; lastOkAt: string | null; errors24h: number; total: number };
  graph: { entities: number; edges: number; profiles: number; links: number };
  repos: { total: number; memoryOn: number; injectOn: number };
  /** Hybrid search: model on disk, vectors stored, why it is off. Present when the caller passes `accHome`. */
  vectors?: VectorStatus;
}

function count(db: AccDatabase, sql: string, ...params: (string | number)[]): number {
  return Number((db.$sqlite.prepare(sql).get(...params) as { n: number }).n);
}

export function memoryDoctor(db: AccDatabase, options: { now?: number; runs?: number; accHome?: string } = {}): MemoryDoctor {
  const now = options.now ?? Date.now();
  const counts = memoryCounts(db);
  const due = pendingSessions(db, { now });
  const settings = listMemorySettings(db);
  const day = new Date(now - 86_400_000).toISOString();
  const lastOk = db.$sqlite.prepare("SELECT created_at AS at FROM memory_extract_runs WHERE status = 'ok' ORDER BY id DESC LIMIT 1").get() as
    { at: string } | undefined;
  return {
    counts,
    queue: {
      due: due.length,
      dueLlm: due.filter((item) => item.llm).length,
      unassignedSessions: count(db, 'SELECT COUNT(*) AS n FROM agent_sessions WHERE workspace_id = ?', UNASSIGNED_WORKSPACE),
      unassignedFolders: count(
        db,
        'SELECT COUNT(DISTINCT origin_path) AS n FROM agent_sessions WHERE workspace_id = ? AND origin_path IS NOT NULL',
        UNASSIGNED_WORKSPACE
      ),
      review: counts.review,
      pairs: listOpenConflicts(db).length,
      promotions: listPromotionSuggestions(db, { limit: 500 }).length,
      proposedDeletes: count(db, "SELECT COUNT(*) AS n FROM memories WHERE delete_proposed_at IS NOT NULL AND status IN ('active', 'pending')"),
    },
    llm: llmUsage(db, now),
    runs: {
      last: listExtractRuns(db, { limit: options.runs ?? 5 }),
      lastOkAt: lastOk?.at ?? null,
      errors24h: count(db, "SELECT COUNT(*) AS n FROM memory_extract_runs WHERE status = 'error' AND created_at >= ?", day),
      total: count(db, 'SELECT COUNT(*) AS n FROM memory_extract_runs'),
    },
    graph: {
      entities: count(db, 'SELECT COUNT(*) AS n FROM memory_entities'),
      edges: count(db, 'SELECT COUNT(*) AS n FROM memory_edges'),
      profiles: count(db, 'SELECT COUNT(*) AS n FROM project_profiles'),
      links: count(db, 'SELECT COUNT(*) AS n FROM memory_entity_links'),
    },
    repos: { total: settings.length, memoryOn: settings.filter((row) => row.enabled).length, injectOn: settings.filter((row) => row.inject).length },
    ...(options.accHome ? { vectors: vectorStatus(db, options.accHome) } : {}),
  };
}
