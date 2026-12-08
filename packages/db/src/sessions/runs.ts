import type { AccDatabase } from '../client.js';
import { ulid } from '../ids.js';

/*
 * Commands a session runs from the Agents page (Smart Run): tests, lint, a dev server. One row per run. The process may live in
 * the web server or in the MCP server of the agent (`run_command`), so the row carries the pid and the log file path: any
 * process can show the output and stop the run.
 */

export type RunStatus = 'running' | 'passed' | 'failed' | 'stopped' | 'timeout';
export type RunRequester = 'user' | 'agent';

export interface SmartRun {
  id: string;
  sessionId: string;
  commandId: string;
  cmd: string;
  cwd: string;
  startedAt: string;
  endedAt: string | null;
  exitCode: number | null;
  logPath: string;
  status: RunStatus;
  pid: number | null;
  /** The process that started the run and watches it. When it is gone, nobody records the end of the run. */
  ownerPid: number | null;
  port: number | null;
  url: string | null;
  signal: string | null;
  requestedBy: RunRequester;
}

export interface NewSmartRun {
  sessionId: string;
  commandId: string;
  cmd: string;
  cwd: string;
  logPath: string;
  pid: number | null;
  ownerPid?: number | null;
  port: number | null;
  requestedBy: RunRequester;
  /** Fixed id, so the log file name and the row agree. */
  id?: string;
  now?: number;
}

interface RunRow {
  id: string;
  session_id: string;
  command_id: string;
  cmd: string;
  cwd: string;
  started_at: string;
  ended_at: string | null;
  exit_code: number | null;
  log_path: string;
  status: string;
  pid: number | null;
  owner_pid: number | null;
  port: number | null;
  url: string | null;
  signal: string | null;
  requested_by: string;
}

const toRun = (row: RunRow): SmartRun => ({
  id: row.id,
  sessionId: row.session_id,
  commandId: row.command_id,
  cmd: row.cmd,
  cwd: row.cwd,
  startedAt: row.started_at,
  endedAt: row.ended_at,
  exitCode: row.exit_code,
  logPath: row.log_path,
  status: row.status as RunStatus,
  pid: row.pid,
  ownerPid: row.owner_pid,
  port: row.port,
  url: row.url,
  signal: row.signal,
  requestedBy: row.requested_by as RunRequester,
});

export function newRunId(now: number = Date.now()): string {
  return ulid(now);
}

export function insertSmartRun(db: AccDatabase, input: NewSmartRun): SmartRun {
  const now = input.now ?? Date.now();
  const id = input.id ?? newRunId(now);
  db.$sqlite
    .prepare(
      `INSERT INTO session_runs (id, session_id, command_id, cmd, cwd, started_at, log_path, status, pid, owner_pid, port, requested_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'running', ?, ?, ?, ?)`
    )
    .run(
      id,
      input.sessionId,
      input.commandId,
      input.cmd,
      input.cwd,
      new Date(now).toISOString(),
      input.logPath,
      input.pid,
      input.ownerPid ?? process.pid,
      input.port,
      input.requestedBy
    );
  return getSmartRun(db, id)!;
}

export function getSmartRun(db: AccDatabase, id: string): SmartRun | null {
  const row = db.$sqlite.prepare('SELECT * FROM session_runs WHERE id = ?').get(id) as RunRow | undefined;
  return row ? toRun(row) : null;
}

/** Newest first. */
export function listSmartRuns(db: AccDatabase, sessionId: string, limit = 50): SmartRun[] {
  return (
    db.$sqlite.prepare('SELECT * FROM session_runs WHERE session_id = ? ORDER BY started_at DESC, id DESC LIMIT ?').all(sessionId, limit) as unknown as RunRow[]
  ).map(toRun);
}

export function updateSmartRun(db: AccDatabase, id: string, patch: { url?: string | null; port?: number | null; pid?: number | null }): void {
  const sets: string[] = [];
  const values: (string | number | null)[] = [];
  for (const [key, column] of [
    ['url', 'url'],
    ['port', 'port'],
    ['pid', 'pid'],
  ] as const) {
    if (patch[key] !== undefined) {
      sets.push(`${column} = ?`);
      values.push(patch[key] ?? null);
    }
  }
  if (sets.length === 0) return;
  db.$sqlite.prepare(`UPDATE session_runs SET ${sets.join(', ')} WHERE id = ?`).run(...values, id);
}

/** Close a run. A run that already ended keeps its first outcome, so a late exit event cannot turn "stopped" into "passed". */
export function finishSmartRun(
  db: AccDatabase,
  id: string,
  outcome: { status: Exclude<RunStatus, 'running'>; exitCode: number | null; signal: string | null; now?: number }
): boolean {
  const result = db.$sqlite
    .prepare("UPDATE session_runs SET status = ?, exit_code = ?, signal = ?, ended_at = ? WHERE id = ? AND status = 'running'")
    .run(outcome.status, outcome.exitCode, outcome.signal, new Date(outcome.now ?? Date.now()).toISOString(), id);
  return Number(result.changes) > 0;
}
