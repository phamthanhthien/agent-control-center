import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase } from './index.js';

// The schema of `main` at 01cf30c (before the nested sessions, multi-agent and usage lanes were merged), as `sqlite_master` held it.
const MAIN_SCHEMA = readFileSync(new URL('./__fixtures__/main-01cf30c-schema.sql', import.meta.url), 'utf8');

function names(sqlite: DatabaseSync, kind: 'table' | 'index'): string[] {
  const rows = sqlite.prepare("SELECT name FROM sqlite_master WHERE type = ? AND name NOT LIKE 'sqlite_%' ORDER BY name").all(kind) as { name: string }[];
  return rows.map((row) => row.name);
}

function columns(sqlite: DatabaseSync, table: string): string[] {
  return (sqlite.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((row) => row.name).sort();
}

function mainDatabase(dir: string): string {
  const file = path.join(dir, 'acc.db');
  const sqlite = new DatabaseSync(file);
  sqlite.exec(MAIN_SCHEMA);
  sqlite
    .prepare(
      `INSERT INTO agent_sessions (id, target_id, native_id, surface, workspace_id, machine_id, started_at, last_event_at, status, tokens_input, tokens_output, model)
       VALUES ('old', 'claude-code', 'n1', 'cli', 'app', 'm1', '2026-12-01T10:00:00Z', '2026-12-01T11:00:00Z', 'ended', 1000, 200, 'sonnet')`
    )
    .run();
  sqlite.prepare("INSERT INTO agent_events (id, session_id, seq, ts, type, native) VALUES ('e1', 'old', 1, '2026-12-01T10:00:00Z', 'prompt', 'hi')").run();
  sqlite.close();
  return file;
}

describe('upgrading a database created by main before the agents lanes', () => {
  it('migrates cleanly, keeps old rows, and ends with the same schema as a fresh database', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'acc-upgrade-'));
    const file = mainDatabase(dir);

    const db = openDatabase(file);
    const upgraded = db.$sqlite;
    const old = upgraded.prepare("SELECT kind, depth, parent_session_id AS parent FROM agent_sessions WHERE id = 'old'").get() as {
      kind: string;
      depth: number;
      parent: string | null;
    };
    expect(old).toEqual({ kind: 'main', depth: 0, parent: null });
    expect(upgraded.prepare("SELECT count(*) AS n FROM agent_events WHERE session_id = 'old'").get()).toEqual({ n: 1 });
    // The usage backfill ran after the table was created, and the old totals are now one session-level row.
    expect(upgraded.prepare("SELECT input_tokens AS i, output_tokens AS o, source FROM session_usage WHERE session_id = 'old'").all()).toEqual([
      { i: 1000, o: 200, source: 'backfill:session' },
    ]);
    for (const table of ['session_runs', 'session_participants', 'session_requests', 'child_broker', 'session_usage'])
      expect(names(upgraded, 'table')).toContain(table);
    // Reported cost columns are added to an old agent_sessions table, and an old row has no cost (null, not 0).
    expect(columns(upgraded, 'agent_sessions')).toEqual(expect.arrayContaining(['cost_amount', 'cost_currency']));
    expect(upgraded.prepare("SELECT cost_amount AS a, cost_currency AS c FROM agent_sessions WHERE id = 'old'").get()).toEqual({ a: null, c: null });
    // Archive: an old session is not archived (null), and the column exists.
    expect(columns(upgraded, 'agent_sessions')).toContain('archived_at');
    expect(upgraded.prepare("SELECT archived_at AS a FROM agent_sessions WHERE id = 'old'").get()).toEqual({ a: null });
    expect(columns(upgraded, 'agent_events')).toContain('agent_id');
    expect(columns(upgraded, 'acp_permissions')).toContain('agent_id');
    const tables = names(upgraded, 'table');
    const indexes = names(upgraded, 'index');
    const shape = Object.fromEntries(tables.map((table) => [table, columns(upgraded, table)]));
    closeDatabase(db);

    // A second open changes nothing.
    const again = openDatabase(file);
    expect(names(again.$sqlite, 'table')).toEqual(tables);
    expect(names(again.$sqlite, 'index')).toEqual(indexes);
    expect(again.$sqlite.prepare("SELECT count(*) AS n FROM session_usage WHERE session_id = 'old'").get()).toEqual({ n: 1 });
    closeDatabase(again);

    // A database created fresh by this code has the same tables, columns and indexes.
    const fresh = openDatabase(path.join(dir, 'fresh', 'acc.db'));
    expect(names(fresh.$sqlite, 'table')).toEqual(tables);
    expect(names(fresh.$sqlite, 'index')).toEqual(indexes);
    for (const table of tables) expect(columns(fresh.$sqlite, table), table).toEqual(shape[table]);
    closeDatabase(fresh);
  });
});
