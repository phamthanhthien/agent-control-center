import { existsSync } from 'node:fs';
import type { AccDatabase } from '../client.js';
import { gitFilesProbe, type GitFilesProbe } from './gitFiles.js';

/*
 * `acc sessions backfill-files`: fills "Files touched" (agent_session_files) of sessions recorded before the table was
 * filled from every source. Two sources, the same ones the live ingest uses:
 *   1. the session's own `file.edit` events (rows with edits > 0);
 *   2. the git fallback (`gitFilesProbe`) for shell edits, stored with edits = 0 and shown as "from git".
 * It only adds or refreshes rows. A row with edits > 0 is never touched, so a second run changes nothing and no path
 * appears twice (the table is keyed by session and path). Nothing is deleted.
 */

export interface FilesBackfillOptions {
  /** One session id. */
  sessionId?: string;
  /** ISO timestamp: only sessions that started at or after it. */
  since?: string;
  /** Count what would change and write nothing. */
  dryRun?: boolean;
  /** Tests inject a fake; defaults to the real git reader. */
  gitFiles?: GitFilesProbe;
}

export interface FilesBackfillResult {
  sessions: number;
  /** Sessions that gained or changed at least one row. */
  changedSessions: number;
  fromEvents: number;
  fromGit: number;
  /** Sessions skipped for the git step because the workspace folder is gone or unknown. */
  noRepo: number;
  dryRun: boolean;
}

interface SessionRow {
  id: string;
  startedAt: string;
  lastEventAt: string;
  endedAt: string | null;
  path: string | null;
}

interface EventFile {
  path: string;
  edits: number;
  added: number | null;
  removed: number | null;
  firstAt: string;
  lastAt: string;
}

export function backfillSessionFiles(db: AccDatabase, options: FilesBackfillOptions = {}): FilesBackfillResult {
  const sqlite = db.$sqlite;
  const probe = options.gitFiles ?? gitFilesProbe;
  const where: string[] = [];
  const args: string[] = [];
  if (options.sessionId) {
    where.push('s.id = ?');
    args.push(options.sessionId);
  }
  if (options.since) {
    where.push('s.started_at >= ?');
    args.push(options.since);
  }
  const sessions = sqlite
    .prepare(
      `SELECT s.id AS id, s.started_at AS startedAt, s.last_event_at AS lastEventAt, s.ended_at AS endedAt, w.path AS path
       FROM agent_sessions s LEFT JOIN workspaces w ON w.id = s.workspace_id
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY s.started_at`
    )
    .all(...args) as unknown as SessionRow[];

  const eventFiles = sqlite.prepare(
    `SELECT path, COUNT(*) AS edits, MIN(ts) AS firstAt, MAX(ts) AS lastAt,
       CASE WHEN COUNT(json_extract(meta_json, '$.added')) = 0 THEN NULL ELSE SUM(COALESCE(json_extract(meta_json, '$.added'), 0)) END AS added,
       CASE WHEN COUNT(json_extract(meta_json, '$.removed')) = 0 THEN NULL ELSE SUM(COALESCE(json_extract(meta_json, '$.removed'), 0)) END AS removed
     FROM agent_events WHERE session_id = ? AND type = 'file.edit' AND path IS NOT NULL AND path NOT LIKE '<outside>/%' GROUP BY path`
  );
  const existing = sqlite.prepare('SELECT edits, added, removed FROM agent_session_files WHERE session_id = ? AND path = ?');
  // Replaces a git-only row (edits = 0) by the real edits; a row that already has edits is left as it is.
  const upsertEvents = sqlite.prepare(
    `INSERT INTO agent_session_files (session_id, path, edits, added, removed, managed, locked, first_at, last_at) VALUES (?, ?, ?, ?, ?, 0, 0, ?, ?)
     ON CONFLICT (session_id, path) DO UPDATE SET edits = excluded.edits, added = excluded.added, removed = excluded.removed,
       first_at = excluded.first_at, last_at = excluded.last_at WHERE edits = 0`
  );
  const upsertGit = sqlite.prepare(
    `INSERT INTO agent_session_files (session_id, path, edits, added, removed, managed, locked, first_at, last_at) VALUES (?, ?, 0, ?, ?, 0, 0, ?, ?)
     ON CONFLICT (session_id, path) DO UPDATE SET added = excluded.added, removed = excluded.removed,
       first_at = excluded.first_at, last_at = excluded.last_at WHERE edits = 0`
  );
  const ranGit = sqlite.prepare(
    "SELECT 1 AS hit FROM agent_events WHERE session_id = ? AND type = 'shell.exec' AND json_extract(meta_json, '$.program') = 'git' AND json_extract(meta_json, '$.sub') IN ('commit', 'merge', 'rebase', 'cherry-pick') LIMIT 1"
  );

  const result: FilesBackfillResult = { sessions: sessions.length, changedSessions: 0, fromEvents: 0, fromGit: 0, noRepo: 0, dryRun: options.dryRun === true };
  const write = !result.dryRun;
  const run = (): void => {
    for (const session of sessions) {
      let changed = false;
      for (const file of eventFiles.all(session.id) as unknown as EventFile[]) {
        const prev = existing.get(session.id, file.path) as { edits: number } | undefined;
        if (prev && prev.edits > 0) continue;
        if (write) upsertEvents.run(session.id, file.path, file.edits, file.added, file.removed, file.firstAt, file.lastAt);
        result.fromEvents += 1;
        changed = true;
      }
      if (session.path && existsSync(session.path)) {
        const startMs = Date.parse(session.startedAt);
        const endMs = Date.parse(session.endedAt ?? session.lastEventAt);
        let list: ReturnType<GitFilesProbe> = [];
        try {
          list = probe({ repo: session.path, startMs, endMs: Math.max(endMs, startMs), committed: Boolean(ranGit.get(session.id)) });
        } catch {
          list = [];
        }
        for (const file of list) {
          const prev = existing.get(session.id, file.path) as { edits: number; added: number | null; removed: number | null } | undefined;
          if (prev && (prev.edits > 0 || (prev.added === file.added && prev.removed === file.removed))) continue;
          const at = new Date(Math.min(Math.max(file.at, startMs), Math.max(endMs, startMs))).toISOString();
          if (write) upsertGit.run(session.id, file.path, file.added, file.removed, at, at);
          result.fromGit += 1;
          changed = true;
        }
      } else result.noRepo += 1;
      if (changed) result.changedSessions += 1;
    }
  };
  if (write) {
    sqlite.exec('BEGIN');
    try {
      run();
      sqlite.exec('COMMIT');
    } catch (error) {
      sqlite.exec('ROLLBACK');
      throw error;
    }
  } else run();
  return result;
}

export function formatBackfill(result: FilesBackfillResult): string {
  const verb = result.dryRun ? 'would add or update' : 'added or updated';
  const skipped = result.noRepo ? `, ${result.noRepo} without a repo folder (git step skipped)` : '';
  return `${result.dryRun ? '[dry run] ' : ''}${result.sessions} sessions checked, ${result.changedSessions} changed: ${verb} ${result.fromEvents} files from events and ${result.fromGit} from git${skipped}`;
}
