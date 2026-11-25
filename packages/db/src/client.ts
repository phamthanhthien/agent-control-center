import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { drizzle, type SqliteRemoteDatabase } from 'drizzle-orm/sqlite-proxy';
import * as schema from './schema.js';

const MIGRATION = `
CREATE TABLE IF NOT EXISTS workspaces (
  id text PRIMARY KEY NOT NULL,
  path text NOT NULL,
  profile_id text,
  delivery text NOT NULL,
  content_mode text NOT NULL,
  updated_at text NOT NULL
);
CREATE TABLE IF NOT EXISTS sync_runs (
  id text PRIMARY KEY NOT NULL,
  workspace_id text NOT NULL,
  machine_id text NOT NULL,
  rules_version text NOT NULL,
  content_mode text NOT NULL,
  result text NOT NULL,
  started_at text NOT NULL,
  finished_at text
);
CREATE TABLE IF NOT EXISTS managed_files (
  workspace_id text NOT NULL,
  path text NOT NULL,
  target_id text NOT NULL,
  sync_run_id text NOT NULL,
  scope text NOT NULL,
  hash text NOT NULL,
  status text NOT NULL,
  PRIMARY KEY (workspace_id, path)
);
CREATE TABLE IF NOT EXISTS drift_events (
  id text PRIMARY KEY NOT NULL,
  workspace_id text NOT NULL,
  machine_id text NOT NULL,
  path text NOT NULL,
  expected_hash text NOT NULL,
  actual_hash text,
  detected_by text NOT NULL,
  resolved_at text
);
`;

export type AccDatabase = SqliteRemoteDatabase<typeof schema> & { $sqlite: DatabaseSync };

export function openDatabase(file: string): AccDatabase {
  if (file !== ':memory:') mkdirSync(path.dirname(file), { recursive: true });
  const sqlite = new DatabaseSync(file);
  sqlite.exec('PRAGMA journal_mode = WAL;');
  sqlite.exec(MIGRATION);
  const db = drizzle(
    async (sql, params, method) => {
      const statement = sqlite.prepare(sql);
      if (method === 'run') {
        statement.run(...params);
        return { rows: [] };
      }
      const columns = statement.columns().map((column) => column.name);
      const objects = statement.all(...params) as Record<string, unknown>[];
      const rows = objects.map((row) => columns.map((name) => row[name]));
      if (method === 'get') return { rows: rows.slice(0, 1) };
      return { rows };
    },
    { schema }
  );
  return Object.assign(db, { $sqlite: sqlite });
}

export function closeDatabase(db: AccDatabase): void {
  db.$sqlite.close();
}
