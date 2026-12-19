import { existsSync, rmSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import type { AccDatabase } from '../client.js';
import { CONTENT_DIR } from './content.js';

/*
 * Archive and delete for the sessions of the Agents page.
 *
 * Archive only sets `agent_sessions.archived_at`. The Agents list hides the session; the Sessions page and Insights read the
 * same rows as before, and `unarchive` clears the mark.
 *
 * Delete removes the session and everything recorded for it: events, files, stored content (rows and the folder under
 * `<ACC_HOME>/content`), permission cards, participants, smart runs and their logs, requests, handoff links and its
 * `session_usage` rows. Usage goes with the session on purpose: Insights sums `session_usage` by day, by agent and by workspace
 * (the last one joins `agent_sessions`), so keeping the rows of a deleted session would make those totals disagree. This is the
 * same thing retention pruning and the ghost-session clean-up already do.
 */

const marks = (n: number): string => Array.from({ length: n }, () => '?').join(',');

/** Ids of the sessions below `ids`, children first-level and deeper, without the ids themselves. */
export function descendantsOf(db: AccDatabase, ids: string[]): string[] {
  const seen = new Set(ids);
  const found: string[] = [];
  let frontier = ids;
  while (frontier.length > 0) {
    const rows = db.$sqlite.prepare(`SELECT id FROM agent_sessions WHERE parent_session_id IN (${marks(frontier.length)})`).all(...frontier) as {
      id: string;
    }[];
    frontier = [];
    for (const row of rows) {
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      found.push(row.id);
      frontier.push(row.id);
    }
  }
  return found;
}

/** Hide the sessions from the Agents list. Returns how many changed. */
export function archiveSessions(db: AccDatabase, ids: string[], now = Date.now()): number {
  if (ids.length === 0) return 0;
  const result = db.$sqlite
    .prepare(`UPDATE agent_sessions SET archived_at = ? WHERE source = 'acp' AND archived_at IS NULL AND id IN (${marks(ids.length)})`)
    .run(new Date(now).toISOString(), ...ids);
  return Number(result.changes);
}

export function unarchiveSessions(db: AccDatabase, ids: string[]): number {
  if (ids.length === 0) return 0;
  const result = db.$sqlite.prepare(`UPDATE agent_sessions SET archived_at = NULL WHERE archived_at IS NOT NULL AND id IN (${marks(ids.length)})`).run(...ids);
  return Number(result.changes);
}

/**
 * Archive the ACP sessions that ended more than `days` ago and are not archived yet. Only the root of a tree is archived, together
 * with its children when all of them ended, so a live child keeps its parent in the list. Returns how many were archived.
 */
export function autoArchiveEnded(db: AccDatabase, days: number, now = Date.now()): number {
  if (!Number.isFinite(days) || days <= 0) return 0;
  const cutoff = new Date(now - days * 86_400_000).toISOString();
  const rows = db.$sqlite
    .prepare(
      `SELECT id FROM agent_sessions WHERE source = 'acp' AND archived_at IS NULL AND status IN ('ended', 'error') AND COALESCE(ended_at, last_event_at) < ?`
    )
    .all(cutoff) as { id: string }[];
  const quiet = new Set(rows.map((row) => row.id));
  const ready = rows.map((row) => row.id).filter((id) => descendantsOf(db, [id]).every((child) => quiet.has(child) || isArchived(db, child)));
  return archiveSessions(db, ready, now);
}

function isArchived(db: AccDatabase, id: string): boolean {
  return Boolean(db.$sqlite.prepare('SELECT 1 AS hit FROM agent_sessions WHERE id = ? AND archived_at IS NOT NULL').get(id));
}

export interface DeleteResult {
  deleted: string[];
  /** Sessions that were not deleted, with the reason in words for the person. */
  refused: { id: string; reason: 'live' | 'worktree' | 'unknown' }[];
}

export interface DeleteOptions {
  /** Also delete the children (and theirs). Without it a child is detached and stays as a main session. */
  withChildren?: boolean;
}

/** The tables that hold rows of one session, in the order they are cleared. */
const BY_SESSION = [
  'agent_events',
  'agent_session_files',
  'agent_content',
  'handoff_sessions',
  'session_usage',
  'acp_permissions',
  'session_runs',
  'session_participants',
];

/**
 * Delete ACP sessions. A session is refused while it is live (not ended or failed) and while its worktree is still active or kept:
 * stop it, or merge or discard the worktree, first. Refusing one session never blocks the others.
 */
export function deleteSessions(db: AccDatabase, accHome: string, ids: string[], options: DeleteOptions = {}): DeleteResult {
  const sqlite = db.$sqlite;
  const result: DeleteResult = { deleted: [], refused: [] };
  const wanted = options.withChildren ? [...new Set([...ids, ...descendantsOf(db, ids)])] : [...new Set(ids)];
  const files: string[] = [];
  const folders: string[] = [];
  sqlite.exec('BEGIN IMMEDIATE');
  try {
    for (const id of wanted) {
      const row = sqlite.prepare("SELECT status, started_at AS startedAt, worktree_state AS wt FROM agent_sessions WHERE id = ? AND source = 'acp'").get(id) as
        { status: string; startedAt: string; wt: string | null } | undefined;
      if (!row) {
        result.refused.push({ id, reason: 'unknown' });
        continue;
      }
      if (row.status !== 'ended' && row.status !== 'error') {
        result.refused.push({ id, reason: 'live' });
        continue;
      }
      if (row.wt === 'active' || row.wt === 'kept') {
        result.refused.push({ id, reason: 'worktree' });
        continue;
      }
      for (const run of sqlite.prepare('SELECT log_path AS log FROM session_runs WHERE session_id = ?').all(id) as { log: string }[]) files.push(run.log);
      for (const table of BY_SESSION) sqlite.prepare(`DELETE FROM ${table} WHERE session_id = ?`).run(id);
      sqlite.prepare('DELETE FROM session_requests WHERE parent_session_id = ? OR target_session_id = ?').run(id, id);
      sqlite.prepare("DELETE FROM drift_events WHERE detected_by = 'agent-session' AND session_id = ?").run(id);
      sqlite.prepare('DELETE FROM gateway_calls WHERE session_id = ?').run(id);
      sqlite.prepare('UPDATE mcp_calls SET session_id = NULL WHERE session_id = ?').run(id);
      // A child of a session that goes away becomes a main session of its own.
      sqlite.prepare("UPDATE agent_sessions SET parent_session_id = NULL, kind = 'main', depth = 0 WHERE parent_session_id = ?").run(id);
      sqlite.prepare('DELETE FROM agent_sessions WHERE id = ?').run(id);
      folders.push(path.join(accHome, CONTENT_DIR, row.startedAt.slice(0, 7), id));
      result.deleted.push(id);
    }
    sqlite.exec('COMMIT');
  } catch (error) {
    sqlite.exec('ROLLBACK');
    throw error;
  }
  // Files go after the commit, so a failed delete never loses content of a session that is still there.
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
  for (const file of files) {
    try {
      if (existsSync(file)) unlinkSync(file);
    } catch {
      // A log that cannot be removed is left; the row is gone, so nothing points at it.
    }
  }
  return result;
}
