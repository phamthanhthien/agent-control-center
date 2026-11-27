import type { AccDatabase } from '../../client.js';

export interface ExtractRunRow {
  id: number;
  sessionId: string;
  workspaceId: string | null;
  /** `rule`, `llm` or `judge` (a call that compares memories). */
  method: string;
  status: string;
  tool: string | null;
  items: number | null;
  inputBytes: number | null;
  durationMs: number | null;
  error: string | null;
  trigger: string | null;
  createdAt: string;
}

/** The extraction log, newest first (Settings → Memory). `since` is an ISO time. */
export function listExtractRuns(db: AccDatabase, options: { limit?: number; method?: string; since?: string } = {}): ExtractRunRow[] {
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (options.method) {
    where.push('method = ?');
    params.push(options.method);
  }
  if (options.since) {
    where.push('created_at >= ?');
    params.push(options.since);
  }
  const rows = db.$sqlite
    .prepare(
      `SELECT id, session_id, workspace_id, method, status, tool, items, input_bytes, duration_ms, error, trigger, created_at FROM memory_extract_runs
        ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT ?`
    )
    .all(...params, options.limit ?? 50) as {
    id: number;
    session_id: string;
    workspace_id: string | null;
    method: string;
    status: string;
    tool: string | null;
    items: number | null;
    input_bytes: number | null;
    duration_ms: number | null;
    error: string | null;
    trigger: string | null;
    created_at: string;
  }[];
  return rows.map((row) => ({
    id: row.id,
    sessionId: row.session_id,
    workspaceId: row.workspace_id,
    method: row.method,
    status: row.status,
    tool: row.tool,
    items: row.items,
    inputBytes: row.input_bytes,
    durationMs: row.duration_ms,
    error: row.error,
    trigger: row.trigger,
    createdAt: row.created_at,
  }));
}
