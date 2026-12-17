import type { AccDatabase } from '../client.js';

/* The database part of the Workspaces pages and the Machines page. The counts are computed in SQL, so the whole managed_files
 * table is never loaded into memory or sent to the browser. The web app (direct mode) and the local server call the same
 * function, so both modes return the same values. Registry, config and disk checks stay with the caller. */

export interface WorkspaceCoreRow {
  id: string;
  path: string;
  delivery: string;
  contentMode: string;
  disabled: boolean;
  projectOnly: boolean;
  /** Files ACC manages in the workspace, any status. */
  files: number;
  managed: number;
  drift: number;
  skipped: number;
  /** Targets that wrote at least one file here, sorted. */
  adapters: string[];
}

export interface WorkspaceCoreRun {
  id: string;
  workspaceId: string;
  machineId: string;
  rulesVersion: string;
  contentMode: string;
  result: string;
  startedAt: string;
  finishedAt: string | null;
  files: number;
}

export interface WorkspaceCoreDrift {
  id: string;
  workspaceId: string;
  machineId: string;
  path: string;
  expected: string;
  actual: string | null;
  detectedBy: string;
  resolvedAt: string | null;
  targetId: string | null;
}

export interface WorkspaceCoreTarget {
  id: string;
  workspaces: number;
  drift: number;
}

export interface WorkspacesCore {
  /** Every workspace id, in table order, even when `workspaceId` narrowed the rest. */
  ids: string[];
  workspaces: WorkspaceCoreRow[];
  /** Newest first. */
  runs: WorkspaceCoreRun[];
  drift: WorkspaceCoreDrift[];
  /** Files whose status is `drift` right now; an open drift event only counts while its file is in this list. */
  driftFiles: { workspaceId: string; path: string }[];
  targets: WorkspaceCoreTarget[];
}

/**
 * Read the workspaces, their sync runs, drift events and per-target counts.
 * With `workspaceId`, only that workspace's rows, runs and drift are returned (an unknown id gives empty lists).
 */
export function readWorkspacesCore(db: AccDatabase, options: { workspaceId?: string; onQuery?: () => void } = {}): WorkspacesCore {
  const only = options.workspaceId;
  const sql = db.$sqlite;
  const all = <T>(text: string, ...params: string[]): T[] => {
    options.onQuery?.();
    return sql.prepare(text).all(...params) as T[];
  };
  const where = (column: string) => (only === undefined ? '' : ` WHERE ${column} = ?`);
  const args = only === undefined ? [] : [only];

  const ids = all<{ id: string }>('SELECT id FROM workspaces').map((row) => row.id);
  const stats = new Map(
    all<{ workspace_id: string; files: number; managed: number; drift: number; skipped: number; adapters: string | null }>(
      `SELECT workspace_id, count(*) AS files,
              sum(CASE WHEN status = 'managed' THEN 1 ELSE 0 END) AS managed,
              sum(CASE WHEN status = 'drift' THEN 1 ELSE 0 END) AS drift,
              sum(CASE WHEN status LIKE '%skip%' THEN 1 ELSE 0 END) AS skipped,
              group_concat(DISTINCT target_id) AS adapters
         FROM managed_files${where('workspace_id')} GROUP BY workspace_id`,
      ...args
    ).map((row) => [row.workspace_id, row])
  );
  const workspaces = all<{
    id: string;
    path: string;
    delivery: string;
    content_mode: string;
    disabled_at: string | null;
    project_only: number;
  }>(`SELECT id, path, delivery, content_mode, disabled_at, project_only FROM workspaces${where('id')}`, ...args).map((row): WorkspaceCoreRow => {
    const stat = stats.get(row.id);
    return {
      id: row.id,
      path: row.path,
      delivery: row.delivery,
      contentMode: row.content_mode,
      disabled: Boolean(row.disabled_at),
      projectOnly: row.project_only === 1,
      files: Number(stat?.files ?? 0),
      managed: Number(stat?.managed ?? 0),
      drift: Number(stat?.drift ?? 0),
      skipped: Number(stat?.skipped ?? 0),
      adapters: stat?.adapters ? [...new Set(stat.adapters.split(','))].sort() : [],
    };
  });

  const runs = all<{
    id: string;
    workspace_id: string;
    machine_id: string;
    rules_version: string;
    content_mode: string;
    result: string;
    started_at: string;
    finished_at: string | null;
    files: number;
  }>(
    `SELECT r.id, r.workspace_id, r.machine_id, r.rules_version, r.content_mode, r.result, r.started_at, r.finished_at,
            (SELECT count(*) FROM managed_files f WHERE f.sync_run_id = r.id) AS files
       FROM sync_runs r${where('r.workspace_id')} ORDER BY r.started_at DESC, r.id`,
    ...args
  ).map((row): WorkspaceCoreRun => ({
    id: row.id,
    workspaceId: row.workspace_id,
    machineId: row.machine_id,
    rulesVersion: row.rules_version,
    contentMode: row.content_mode,
    result: row.result,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    files: Number(row.files),
  }));

  const drift = all<{
    id: string;
    workspace_id: string;
    machine_id: string;
    path: string;
    expected_hash: string;
    actual_hash: string | null;
    detected_by: string;
    resolved_at: string | null;
    target_id: string | null;
  }>(
    `SELECT e.id, e.workspace_id, e.machine_id, e.path, e.expected_hash, e.actual_hash, e.detected_by, e.resolved_at,
            (SELECT f.target_id FROM managed_files f WHERE f.workspace_id = e.workspace_id AND f.path = e.path) AS target_id
       FROM drift_events e${where('e.workspace_id')}`,
    ...args
  ).map((row): WorkspaceCoreDrift => ({
    id: row.id,
    workspaceId: row.workspace_id,
    machineId: row.machine_id,
    path: row.path,
    expected: row.expected_hash,
    actual: row.actual_hash,
    detectedBy: row.detected_by,
    resolvedAt: row.resolved_at,
    targetId: row.target_id,
  }));

  const driftFiles = all<{ workspace_id: string; path: string }>(
    `SELECT workspace_id, path FROM managed_files WHERE status = 'drift'${only === undefined ? '' : ' AND workspace_id = ?'}`,
    ...args
  ).map((row) => ({ workspaceId: row.workspace_id, path: row.path }));

  const targets = all<{ target_id: string; workspaces: number; drift: number }>(
    `SELECT target_id, count(DISTINCT workspace_id) AS workspaces, sum(CASE WHEN status = 'drift' THEN 1 ELSE 0 END) AS drift
       FROM managed_files GROUP BY target_id`
  ).map((row): WorkspaceCoreTarget => ({ id: row.target_id, workspaces: Number(row.workspaces), drift: Number(row.drift) }));

  return { ids, workspaces, runs, drift, driftFiles, targets };
}
