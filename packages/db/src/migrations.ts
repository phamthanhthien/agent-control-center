import { chmodSync, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';

/**
 * One-off data rewrites (26/11 to 27/11 hygiene pass). Each one is recorded in `data_migrations`, so it runs once, and each
 * one is idempotent on its own: running it on already clean data changes nothing. Before the first rewrite that has work to
 * do, the database is copied into `<home>/backup/` (mode 600).
 */

/** A session that opened and closed in under 2 s with nothing in between: Cursor fires `sessionEnd` for an empty chat tab. */
export const GHOST_MAX_MS = 2000;
export const GHOST_PREDICATE = `(agent_sessions.ended_at IS NOT NULL
  AND (julianday(agent_sessions.ended_at) - julianday(agent_sessions.started_at)) * 86400000 < ${GHOST_MAX_MS}
  AND NOT EXISTS (SELECT 1 FROM agent_events e WHERE e.session_id = agent_sessions.id AND e.type NOT IN ('session.start', 'session.end')))`;

/** Shell rows written one per chained command (before 35463d7) sit next to each other with the same timestamp. */
const SAME_CALL_MS = 5;

interface Migration {
  id: string;
  /** Cheap check: is there anything to rewrite? A migration with no work is only recorded, no backup is made. */
  pending: (sqlite: DatabaseSync) => boolean;
  run: (sqlite: DatabaseSync) => Record<string, number>;
}

interface ShellRow {
  id: string;
  seq: number;
  ts: string;
  type: string;
  native: string;
  tool: string | null;
  useId: string | null;
}

/** Ids of shell.exec rows that repeat the first shell.exec of the same tool call. */
function duplicateShellRows(sqlite: DatabaseSync): string[] {
  const sessions = sqlite.prepare("SELECT DISTINCT session_id AS id FROM agent_events WHERE type = 'shell.exec'").all() as { id: string }[];
  const rows = sqlite.prepare(
    "SELECT id, seq, ts, type, native, tool, json_extract(meta_json, '$.useId') AS useId FROM agent_events WHERE session_id = ? ORDER BY seq"
  );
  const drop: string[] = [];
  for (const session of sessions) {
    let head: ShellRow | null = null;
    for (const row of rows.all(session.id) as unknown as ShellRow[]) {
      if (row.type !== 'shell.exec') {
        head = null;
        continue;
      }
      const same =
        head !== null &&
        head.native === row.native &&
        head.tool === row.tool &&
        !head.useId &&
        !row.useId &&
        Math.abs(Date.parse(row.ts) - Date.parse(head.ts)) <= SAME_CALL_MS;
      if (same) drop.push(row.id);
      else head = row;
    }
  }
  return drop;
}

const COLLAPSE_SHELL: Migration = {
  id: '20261127-collapse-shell-rows',
  pending: (sqlite) => duplicateShellRows(sqlite).length > 0,
  run: (sqlite) => {
    const drop = duplicateShellRows(sqlite);
    const remove = sqlite.prepare('DELETE FROM agent_events WHERE id = ?');
    const unlink = sqlite.prepare('UPDATE agent_content SET event_id = NULL WHERE event_id = ?');
    for (const id of drop) {
      unlink.run(id);
      remove.run(id);
    }
    return { shellRowsRemoved: drop.length };
  },
};

const REMOVE_GHOSTS: Migration = {
  id: '20261127-remove-ghost-sessions',
  pending: (sqlite) => Boolean(sqlite.prepare(`SELECT 1 AS hit FROM agent_sessions WHERE ${GHOST_PREDICATE} LIMIT 1`).get()),
  run: (sqlite) => {
    const ids = (sqlite.prepare(`SELECT id FROM agent_sessions WHERE ${GHOST_PREDICATE}`).all() as { id: string }[]).map((row) => row.id);
    for (const id of ids) {
      for (const table of ['agent_events', 'agent_session_files', 'agent_content', 'handoff_sessions', 'session_usage']) {
        sqlite.prepare(`DELETE FROM ${table} WHERE session_id = ?`).run(id);
      }
      sqlite.prepare("DELETE FROM drift_events WHERE detected_by = 'agent-session' AND session_id = ?").run(id);
      sqlite.prepare('UPDATE mcp_calls SET session_id = NULL WHERE session_id = ?').run(id);
      sqlite.prepare('DELETE FROM agent_sessions WHERE id = ?').run(id);
    }
    return { ghostSessionsRemoved: ids.length };
  },
};

// Kiro IDE session ids start with `sess_`, kiro-cli ids are plain UUIDs.
const IDE_WHERE = "target_id = 'kiro' AND surface = 'unknown' AND native_id LIKE 'sess\\_%' ESCAPE '\\'";
const BACKFILL_IDE: Migration = {
  id: '20261127-backfill-kiro-ide-surface',
  pending: (sqlite) => Boolean(sqlite.prepare(`SELECT 1 AS hit FROM agent_sessions WHERE ${IDE_WHERE} LIMIT 1`).get()),
  run: (sqlite) => {
    const result = sqlite.prepare(`UPDATE agent_sessions SET surface = 'ide' WHERE ${IDE_WHERE}`).run();
    // A handoff thread remembers the surface of its last session.
    sqlite
      .prepare(
        "UPDATE handoffs SET last_surface = 'ide' WHERE last_surface = 'unknown' AND last_session_id IN (SELECT id FROM agent_sessions WHERE surface = 'ide')"
      )
      .run();
    return { sessionsUpdated: Number(result.changes) };
  },
};

// Sessions imported before `session_usage` existed keep their totals in agent_sessions; give each one a session-level row.
const USAGE_TO_BACKFILL = `FROM agent_sessions s WHERE (s.tokens_input IS NOT NULL OR s.tokens_output IS NOT NULL OR s.tokens_cache_read IS NOT NULL
  OR s.tokens_cache_write IS NOT NULL) AND NOT EXISTS (SELECT 1 FROM session_usage u WHERE u.session_id = s.id)`;
const BACKFILL_USAGE: Migration = {
  id: '20261209-backfill-session-usage',
  pending: (sqlite) => Boolean(sqlite.prepare(`SELECT 1 AS hit ${USAGE_TO_BACKFILL} LIMIT 1`).get()),
  run: (sqlite) => {
    const result = sqlite
      .prepare(
        `INSERT INTO session_usage (session_id, agent_id, model, turn_seq, input_tokens, output_tokens, cached_tokens, ts, source)
         SELECT s.id, s.target_id, s.model, NULL, s.tokens_input, s.tokens_output,
           CASE WHEN s.tokens_cache_read IS NULL AND s.tokens_cache_write IS NULL THEN NULL ELSE COALESCE(s.tokens_cache_read, 0) + COALESCE(s.tokens_cache_write, 0) END,
           s.last_event_at, 'backfill:session' ${USAGE_TO_BACKFILL}`
      )
      .run();
    return { usageRowsAdded: Number(result.changes) };
  },
};

export const DATA_MIGRATIONS: Migration[] = [COLLAPSE_SHELL, REMOVE_GHOSTS, BACKFILL_IDE, BACKFILL_USAGE];

function databaseFile(sqlite: DatabaseSync): string | null {
  const row = (sqlite.prepare('PRAGMA database_list').all() as { name: string; file: string }[]).find((item) => item.name === 'main');
  return row?.file ? row.file : null;
}

/** Copy the live database (WAL included) into `<home>/backup/`, readable by the owner only. Returns the copy's path. */
export function backupBeforeRewrite(sqlite: DatabaseSync, label: string): string | null {
  const file = databaseFile(sqlite);
  if (!file || !existsSync(file)) return null;
  const dir = path.join(path.dirname(file), 'backup');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  const destination = path.join(dir, `acc.db.before-${label}-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  sqlite.prepare('VACUUM INTO ?').run(destination);
  chmodSync(destination, 0o600);
  return destination;
}

export interface DataMigrationResult {
  applied: { id: string; detail: Record<string, number> }[];
  backup: string | null;
}

/** Run the migrations that are not recorded yet. Safe to call from several processes: the work happens under one write lock. */
export function runDataMigrations(sqlite: DatabaseSync, migrations: Migration[] = DATA_MIGRATIONS): DataMigrationResult {
  sqlite.exec('CREATE TABLE IF NOT EXISTS data_migrations (id text PRIMARY KEY NOT NULL, applied_at text NOT NULL, detail text)');
  const done = new Set((sqlite.prepare('SELECT id FROM data_migrations').all() as { id: string }[]).map((row) => row.id));
  const todo = migrations.filter((migration) => !done.has(migration.id));
  const result: DataMigrationResult = { applied: [], backup: null };
  if (todo.length === 0) return result;
  const record = sqlite.prepare('INSERT OR IGNORE INTO data_migrations (id, applied_at, detail) VALUES (?, ?, ?)');
  if (todo.some((migration) => migration.pending(sqlite))) {
    try {
      result.backup = backupBeforeRewrite(sqlite, 'data-hygiene');
    } catch {
      // An in-memory database has nothing to copy.
    }
  }
  sqlite.exec('BEGIN IMMEDIATE');
  try {
    const recorded = new Set((sqlite.prepare('SELECT id FROM data_migrations').all() as { id: string }[]).map((row) => row.id));
    for (const migration of todo) {
      if (recorded.has(migration.id)) continue;
      const detail = migration.pending(sqlite) ? migration.run(sqlite) : {};
      record.run(migration.id, new Date().toISOString(), JSON.stringify(detail));
      result.applied.push({ id: migration.id, detail });
    }
    sqlite.exec('COMMIT');
  } catch (error) {
    sqlite.exec('ROLLBACK');
    throw error;
  }
  return result;
}

/** acc.db and its WAL files 600, the backup folder 700 and the copies in it 600. Windows has no such modes; errors are ignored. */
export function tightenPermissions(file: string): void {
  const set = (target: string, mode: number): void => {
    try {
      if (existsSync(target) && (statSync(target).mode & 0o777) !== mode) chmodSync(target, mode);
    } catch {
      // Not ours to change, or the platform has no modes.
    }
  };
  for (const suffix of ['', '-wal', '-shm']) set(`${file}${suffix}`, 0o600);
  const backups = path.join(path.dirname(file), 'backup');
  if (!existsSync(backups)) return;
  set(backups, 0o700);
  try {
    for (const name of readdirSync(backups)) set(path.join(backups, name), statSync(path.join(backups, name)).isDirectory() ? 0o700 : 0o600);
  } catch {
    // Listing failed; the folder mode is already set.
  }
}
