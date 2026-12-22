import { statSync } from 'node:fs';
import type { AccDatabase } from '../client.js';

export const DEFAULT_RETENTION_DAYS = 180;
const BATCH = 5000;
const VACUUM_THRESHOLD_BYTES = 200 * 1024 * 1024;

export interface PruneOptions {
  days?: number;
  /** Delete every telemetry row regardless of age. */
  all?: boolean;
  now?: number;
}

export interface PruneResult {
  sessions: number;
  events: number;
  files: number;
  mcpCalls: number;
  driftEvents: number;
}

function deleteBatches(db: AccDatabase, select: string, params: unknown[], table: string, key = 'rowid'): number {
  const sqlite = db.$sqlite;
  let total = 0;
  for (;;) {
    const result = sqlite.prepare(`DELETE FROM ${table} WHERE ${key} IN (SELECT ${key} FROM ${select} LIMIT ${BATCH})`).run(...(params as never[]));
    const changed = Number(result.changes);
    total += changed;
    if (changed < BATCH) return total;
  }
}

/**
 * Delete telemetry older than the retention window (A13: 180 days), in batches of 5000 so the database is never
 * locked for long, then hand the space back. `all` clears sessions, events, files, mcp_calls and agent-session drift.
 */
export function pruneTelemetry(db: AccDatabase, options: PruneOptions = {}): PruneResult {
  const cutoff = options.all
    ? '9999-12-31T23:59:59.999Z'
    : new Date((options.now ?? Date.now()) - (options.days ?? DEFAULT_RETENTION_DAYS) * 86_400_000).toISOString();
  const sqlite = db.$sqlite;
  const result: PruneResult = { sessions: 0, events: 0, files: 0, mcpCalls: 0, driftEvents: 0 };
  // An imported session is old by definition; its retention counts from the import, not from its last event.
  const old = `(SELECT id FROM agent_sessions WHERE last_event_at < ? AND COALESCE(imported_at, '') < ?)`;
  deleteBatches(db, `gateway_calls WHERE session_id IN ${old}`, [cutoff, cutoff], 'gateway_calls');
  const orphanCutoff = new Date((options.now ?? Date.now()) - 90 * 86400000).toISOString();
  if (options.all) deleteBatches(db, 'gateway_calls', [], 'gateway_calls');
  else
    deleteBatches(
      db,
      'gateway_calls WHERE ts < ? AND (session_id IS NULL OR NOT EXISTS (SELECT 1 FROM agent_sessions WHERE id=gateway_calls.session_id))',
      [orphanCutoff],
      'gateway_calls'
    );
  result.events += deleteBatches(db, `agent_events WHERE session_id IN ${old}`, [cutoff, cutoff], 'agent_events');
  result.events += deleteBatches(
    db,
    'agent_events WHERE ts < ? AND session_id NOT IN (SELECT id FROM agent_sessions WHERE imported_at >= ?)',
    [cutoff, cutoff],
    'agent_events'
  );
  result.files += deleteBatches(db, `agent_session_files WHERE session_id IN ${old}`, [cutoff, cutoff], 'agent_session_files');
  result.driftEvents += deleteBatches(db, `drift_events WHERE detected_by = 'agent-session' AND session_id IN ${old}`, [cutoff, cutoff], 'drift_events');
  deleteBatches(db, `session_usage WHERE session_id IN ${old}`, [cutoff, cutoff], 'session_usage');
  // Corrections keep the retention of the session content they came from (docs/design/rules-audit.md §2.3).
  deleteBatches(db, 'rule_corrections WHERE created_at < ?', [cutoff], 'rule_corrections');
  result.mcpCalls += deleteBatches(db, 'mcp_calls WHERE ts < ?', [cutoff], 'mcp_calls');
  if (options.all) {
    result.driftEvents += deleteBatches(db, "drift_events WHERE detected_by = 'agent-session'", [], 'drift_events');
    result.mcpCalls += deleteBatches(db, 'mcp_calls', [], 'mcp_calls');
  }
  result.sessions += deleteBatches(db, "agent_sessions WHERE last_event_at < ? AND COALESCE(imported_at, '') < ?", [cutoff, cutoff], 'agent_sessions');
  const removed = result.sessions + result.events + result.files + result.mcpCalls;
  if (removed > 0) {
    sqlite.exec('PRAGMA incremental_vacuum;');
    const file = (sqlite.prepare('PRAGMA database_list').all() as { name: string; file: string }[]).find((row) => row.name === 'main')?.file;
    if (file) {
      try {
        if (statSync(file).size > VACUUM_THRESHOLD_BYTES) sqlite.exec('VACUUM;');
      } catch {
        // An in-memory database has no file to measure.
      }
    }
  }
  return result;
}
