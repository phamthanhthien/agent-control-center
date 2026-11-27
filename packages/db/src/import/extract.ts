import type { AccDatabase } from '../client.js';
import { MIN_TURNS, extractSession, makeContext, type ExtractOptions, type SessionRun } from '../memory/extract/pipeline.js';
import { UNASSIGNED_WORKSPACE } from './write.js';

export interface ImportExtractResult {
  /** Sessions the rule tier read. */
  sessions: number;
  /** Not read: no workspace to keep a memory in, or too short. */
  skipped: number;
  rule: { created: number; merged: number };
  llm: { calls: number; created: number; merged: number; errors: number; limited: number };
  runs: SessionRun[];
}

/**
 * Run memory extraction over the sessions an import just wrote: the rule tier for every one, the LLM tier only while the
 * daily limit of the workspace and the caps of this call allow (the limits are not raised). Newest sessions first, so the
 * few LLM calls go to the work that is freshest. Sessions in no registered workspace have nowhere to keep a memory and
 * are left alone. What the caps leave over stays queued for the normal tick.
 */
export function extractImported(
  db: AccDatabase,
  ids: string[],
  options: Omit<ExtractOptions, 'trigger'> & { caps?: ExtractOptions['llmCaps'] }
): ImportExtractResult {
  const ctx = makeContext({ ...options, llmCaps: options.caps ?? options.llmCaps, trigger: 'backfill' });
  const result: ImportExtractResult = {
    sessions: 0,
    skipped: 0,
    rule: { created: 0, merged: 0 },
    llm: { calls: 0, created: 0, merged: 0, errors: 0, limited: 0 },
    runs: [],
  };
  const find = db.$sqlite.prepare('SELECT workspace_id AS ws, turns, last_event_at AS last FROM agent_sessions WHERE id = ?');
  const rows = ids
    .map((id) => ({ id, ...(find.get(id) as { ws: string; turns: number; last: string } | undefined) }))
    .filter((row): row is { id: string; ws: string; turns: number; last: string } => row.ws !== undefined)
    .sort((a, b) => b.last.localeCompare(a.last));
  for (const row of rows) {
    if (row.ws === UNASSIGNED_WORKSPACE || row.turns < MIN_TURNS) {
      result.skipped += 1;
      continue;
    }
    const run = extractSession(db, row.id, ctx);
    result.runs.push(run);
    if (run.skipped) {
      result.skipped += 1;
      continue;
    }
    result.sessions += 1;
    if (run.rule) {
      result.rule.created += run.rule.created;
      result.rule.merged += run.rule.merged;
    }
    if (run.llm?.status === 'ok') {
      result.llm.calls += 1;
      result.llm.created += run.llm.created;
      result.llm.merged += run.llm.merged;
    } else if (run.llm?.status === 'error') {
      result.llm.calls += 1;
      result.llm.errors += 1;
    } else if (run.llm?.status === 'limit' || run.llm?.status === 'capped') result.llm.limited += 1;
  }
  return result;
}

/** Imported sessions in a registered workspace that no rule-tier run has read yet: what an interrupted or capped extraction left. */
export function unextractedImports(db: AccDatabase): string[] {
  return (
    db.$sqlite
      .prepare(
        `SELECT s.id FROM agent_sessions s WHERE s.source = 'import' AND s.workspace_id <> ? AND s.turns >= ?
           AND NOT EXISTS (SELECT 1 FROM memory_extract_runs r WHERE r.session_id = s.id AND r.method = 'rule' AND r.status = 'ok')
         ORDER BY s.last_event_at DESC`
      )
      .all(UNASSIGNED_WORKSPACE, MIN_TURNS) as { id: string }[]
  ).map((row) => row.id);
}
