import { chmodSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { drizzle, type SqliteRemoteDatabase } from 'drizzle-orm/sqlite-proxy';
import { AUDIT_DDL } from './audit/ddl.js';
import { CORRECTIONS_DDL } from './corrections/ddl.js';
import { GATEWAY_DDL } from './gateway/ddl.js';
import { MEMORY_DDL, assertFts5 } from './memory/ddl.js';
import { loadVectorExtension } from './memory/vector/vec.js';
import { runDataMigrations, tightenPermissions } from './migrations.js';
import * as schema from './schema.js';

const MIGRATION = `
CREATE TABLE IF NOT EXISTS config_writes (
  id text PRIMARY KEY NOT NULL,
  path text NOT NULL,
  at text NOT NULL,
  "by" text NOT NULL,
  status text NOT NULL CHECK (status IN ('written', 'unchanged', 'refused')),
  reason text,
  backup_id text,
  owned_json text
);
CREATE INDEX IF NOT EXISTS config_writes_path ON config_writes (path, at);
CREATE TABLE IF NOT EXISTS workspaces (
  id text PRIMARY KEY NOT NULL,
  path text NOT NULL,
  profile_id text,
  delivery text NOT NULL,
  content_mode text NOT NULL,
  updated_at text NOT NULL,
  disabled_at text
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
  resolved_at text,
  session_id text
);
CREATE TABLE IF NOT EXISTS agent_sessions (
  id text PRIMARY KEY NOT NULL,
  target_id text NOT NULL,
  native_id text,
  inferred integer NOT NULL DEFAULT 0,
  surface text NOT NULL DEFAULT 'unknown',
  workspace_id text NOT NULL,
  machine_id text NOT NULL,
  member_id text NOT NULL DEFAULT 'me',
  mode text,
  model text,
  git_branch text,
  rules_version text,
  started_at text NOT NULL,
  last_event_at text NOT NULL,
  ended_at text,
  end_reason text,
  status text NOT NULL,
  turns integer NOT NULL DEFAULT 0,
  tool_calls integer NOT NULL DEFAULT 0,
  tool_failures integer NOT NULL DEFAULT 0,
  file_edits integer NOT NULL DEFAULT 0,
  mcp_calls integer NOT NULL DEFAULT 0,
  rules_source text NOT NULL DEFAULT 'none',
  locked_edits integer NOT NULL DEFAULT 0,
  managed_edits integer NOT NULL DEFAULT 0,
  subagents integer NOT NULL DEFAULT 0,
  context_peak_pct integer,
  spec_feature text,
  source text,
  origin_path text,
  title text,
  imported_at text
);
CREATE UNIQUE INDEX IF NOT EXISTS agent_sessions_native ON agent_sessions (target_id, machine_id, native_id);
CREATE INDEX IF NOT EXISTS agent_sessions_ws_started ON agent_sessions (workspace_id, started_at);
CREATE TABLE IF NOT EXISTS session_alerts (
  id text PRIMARY KEY NOT NULL,
  session_id text NOT NULL REFERENCES agent_sessions(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('stuck', 'looping', 'drifting')),
  reason text NOT NULL,
  severity text NOT NULL CHECK (severity IN ('info', 'warn', 'critical')),
  evidence_json text NOT NULL,
  opened_at text NOT NULL,
  last_seen_at text NOT NULL,
  closed_at text,
  closed_by text,
  UNIQUE (session_id, reason, opened_at)
);
CREATE INDEX IF NOT EXISTS session_alerts_open ON session_alerts (closed_at, last_seen_at);
CREATE UNIQUE INDEX IF NOT EXISTS session_alerts_active_reason ON session_alerts (session_id, reason) WHERE closed_at IS NULL;
CREATE TABLE IF NOT EXISTS agent_events (
  id text PRIMARY KEY NOT NULL,
  session_id text NOT NULL,
  seq integer NOT NULL,
  ts text NOT NULL,
  type text NOT NULL,
  native text NOT NULL,
  tool text,
  category text,
  path text,
  ok integer,
  duration_ms integer,
  meta_json text
);
CREATE INDEX IF NOT EXISTS agent_events_session ON agent_events (session_id, seq);
CREATE INDEX IF NOT EXISTS agent_events_ts ON agent_events (ts);
CREATE TABLE IF NOT EXISTS agent_session_files (
  session_id text NOT NULL,
  path text NOT NULL,
  edits integer NOT NULL,
  added integer,
  removed integer,
  managed integer NOT NULL DEFAULT 0,
  locked integer NOT NULL DEFAULT 0,
  first_at text NOT NULL,
  last_at text NOT NULL,
  PRIMARY KEY (session_id, path)
);
CREATE TABLE IF NOT EXISTS mcp_calls (
  id text PRIMARY KEY NOT NULL,
  ts text NOT NULL,
  tool text NOT NULL,
  arg_keys_json text,
  artifact_ids_json text,
  client_name text,
  client_version text,
  workspace_id text,
  session_id text,
  duration_ms integer
);
CREATE INDEX IF NOT EXISTS mcp_calls_ts ON mcp_calls (ts);
CREATE TABLE IF NOT EXISTS hook_health (
  target_id text NOT NULL,
  workspace_id text NOT NULL,
  native text NOT NULL,
  last_seen_at text,
  count integer NOT NULL DEFAULT 0,
  p95_ms integer,
  last_problem text,
  PRIMARY KEY (target_id, workspace_id, native)
);
CREATE TABLE IF NOT EXISTS artifact_switches (
  id integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  kind text NOT NULL CHECK (kind IN ('rule', 'skill')),
  artifact_id text NOT NULL,
  workspace_id text,
  state text NOT NULL CHECK (state IN ('on', 'off')),
  updated_at text NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS artifact_switches_workspace ON artifact_switches (kind, artifact_id, workspace_id);
CREATE UNIQUE INDEX IF NOT EXISTS artifact_switches_global ON artifact_switches (kind, artifact_id) WHERE workspace_id IS NULL;
CREATE TABLE IF NOT EXISTS artifact_switch_changes (
  id integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  kind text NOT NULL,
  artifact_id text NOT NULL,
  workspace_id text,
  from_state text NOT NULL,
  to_state text NOT NULL,
  source text NOT NULL,
  machine_id text NOT NULL,
  at text NOT NULL
);
CREATE INDEX IF NOT EXISTS artifact_switch_changes_at ON artifact_switch_changes (at);
CREATE TABLE IF NOT EXISTS spec_features (
  workspace_id text NOT NULL,
  feature_id text NOT NULL,
  stage text NOT NULL,
  tasks_total integer NOT NULL DEFAULT 0,
  tasks_done integer NOT NULL DEFAULT 0,
  artifacts_json text NOT NULL,
  last_session_id text,
  updated_at text NOT NULL,
  PRIMARY KEY (workspace_id, feature_id)
);
CREATE TABLE IF NOT EXISTS speckit_installs (
  workspace_id text PRIMARY KEY NOT NULL,
  version text,
  integrations_json text NOT NULL,
  default_integration text,
  extensions_json text NOT NULL,
  indexed_at text NOT NULL
);
CREATE TABLE IF NOT EXISTS speckit_skills (
  workspace_id text NOT NULL,
  name text NOT NULL,
  description text NOT NULL,
  source text NOT NULL,
  version text,
  source_path text NOT NULL,
  content_hash text NOT NULL,
  integration text NOT NULL,
  format text NOT NULL,
  indexed_at text NOT NULL,
  PRIMARY KEY (workspace_id, name)
);
CREATE INDEX IF NOT EXISTS speckit_skills_name ON speckit_skills (name);
CREATE TABLE IF NOT EXISTS agent_content (
  id text PRIMARY KEY NOT NULL,
  session_id text NOT NULL,
  event_id text,
  ts text NOT NULL,
  kind text NOT NULL,
  file text NOT NULL,
  member_offset integer NOT NULL,
  member_length integer NOT NULL,
  line integer NOT NULL,
  size integer NOT NULL,
  tool text,
  use_id text
);
CREATE INDEX IF NOT EXISTS agent_content_session ON agent_content (session_id, ts);
CREATE INDEX IF NOT EXISTS agent_content_event ON agent_content (event_id);
CREATE TABLE IF NOT EXISTS workspace_content (
  workspace_id text PRIMARY KEY NOT NULL,
  state text NOT NULL CHECK (state IN ('on', 'off')),
  updated_at text NOT NULL
);
CREATE TABLE IF NOT EXISTS handoffs (
  id text PRIMARY KEY NOT NULL,
  workspace_id text NOT NULL,
  branch text NOT NULL,
  spec text NOT NULL DEFAULT '',
  status text NOT NULL,
  auto_json text NOT NULL,
  narrative_json text,
  narrative_at text,
  updated_at text NOT NULL,
  last_session_id text,
  last_tool text,
  last_surface text
);
CREATE UNIQUE INDEX IF NOT EXISTS handoffs_thread ON handoffs (workspace_id, branch, spec);
CREATE TABLE IF NOT EXISTS handoff_sessions (
  handoff_id text NOT NULL,
  session_id text NOT NULL,
  PRIMARY KEY (handoff_id, session_id)
);
CREATE TABLE IF NOT EXISTS handoff_cleared (
  workspace_id text NOT NULL,
  branch text NOT NULL,
  cleared_at text NOT NULL,
  PRIMARY KEY (workspace_id, branch)
);
CREATE TABLE IF NOT EXISTS handoff_settings (
  workspace_id text PRIMARY KEY NOT NULL,
  enabled text CHECK (enabled IS NULL OR enabled IN ('on', 'off')),
  inject text CHECK (inject IS NULL OR inject IN ('on', 'off')),
  summarize_tool text CHECK (summarize_tool IS NULL OR summarize_tool IN ('kiro', 'cursor', 'off')),
  updated_at text NOT NULL
);
CREATE TABLE IF NOT EXISTS acp_permissions (
  id text PRIMARY KEY NOT NULL,
  session_id text NOT NULL,
  tool_call_id text NOT NULL,
  title text NOT NULL,
  kind text,
  detail text,
  options_json text NOT NULL,
  status text NOT NULL CHECK (status IN ('pending', 'allowed', 'rejected', 'cancelled')),
  decision text CHECK (decision IS NULL OR decision IN ('allow_once', 'allow_session', 'reject')),
  decided_by text,
  requested_at text NOT NULL,
  decided_at text
);
CREATE INDEX IF NOT EXISTS acp_permissions_session ON acp_permissions (session_id, requested_at);
CREATE INDEX IF NOT EXISTS acp_permissions_status ON acp_permissions (status, requested_at);
CREATE TABLE IF NOT EXISTS session_runs (
  id text PRIMARY KEY NOT NULL,
  session_id text NOT NULL,
  command_id text NOT NULL,
  cmd text NOT NULL,
  cwd text NOT NULL,
  started_at text NOT NULL,
  ended_at text,
  exit_code integer,
  log_path text NOT NULL,
  status text NOT NULL CHECK (status IN ('running', 'passed', 'failed', 'stopped', 'timeout')),
  pid integer,
  owner_pid integer,
  port integer,
  url text,
  signal text,
  requested_by text NOT NULL CHECK (requested_by IN ('user', 'agent'))
);
CREATE INDEX IF NOT EXISTS session_runs_session ON session_runs (session_id, started_at);
CREATE TABLE IF NOT EXISTS session_participants (
  session_id text NOT NULL,
  agent_id text NOT NULL,
  model text,
  host_session_id text,
  native_id text,
  joined_at text NOT NULL,
  last_turn_seq integer NOT NULL DEFAULT 0,
  PRIMARY KEY (session_id, agent_id)
);
CREATE INDEX IF NOT EXISTS session_participants_native ON session_participants (native_id);
CREATE TABLE IF NOT EXISTS session_requests (
  id text PRIMARY KEY NOT NULL,
  kind text NOT NULL CHECK (kind IN ('start', 'send')),
  parent_session_id text NOT NULL,
  target_session_id text,
  payload_json text NOT NULL,
  permission_id text,
  status text NOT NULL CHECK (status IN ('queued', 'handling', 'done', 'error', 'cancelled')),
  result_json text,
  requested_at text NOT NULL,
  handled_at text
);
CREATE INDEX IF NOT EXISTS session_requests_status ON session_requests (status, requested_at);
CREATE INDEX IF NOT EXISTS session_requests_parent ON session_requests (parent_session_id, requested_at);
CREATE INDEX IF NOT EXISTS session_requests_target ON session_requests (target_session_id) WHERE kind = 'start';
CREATE TABLE IF NOT EXISTS child_broker (
  id integer PRIMARY KEY NOT NULL CHECK (id = 1),
  beat_at integer NOT NULL,
  max_hosts integer NOT NULL,
  live_hosts integer NOT NULL,
  pid integer NOT NULL
);
CREATE TABLE IF NOT EXISTS workspace_tools (
  workspace_id text NOT NULL,
  tool_id text NOT NULL,
  enabled integer NOT NULL CHECK (enabled IN (0, 1)),
  updated_at text NOT NULL,
  PRIMARY KEY (workspace_id, tool_id)
);
CREATE TABLE IF NOT EXISTS workspace_load_overrides (
  workspace_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('rule', 'skill','agent','mcp')),
  artifact_id text NOT NULL,
  mode text NOT NULL CHECK (mode IN ('on-demand','pinned')),
  updated_at text NOT NULL,
  PRIMARY KEY (workspace_id, kind, artifact_id)
);
CREATE TABLE IF NOT EXISTS workspace_homes (
  workspace_id text PRIMARY KEY NOT NULL,
  home_id text NOT NULL,
  manifest_id text NOT NULL,
  matched_by text NOT NULL CHECK (matched_by IN ('remote', 'folder', 'manual')),
  applied_sha text,
  updated_at text NOT NULL
);
CREATE TABLE IF NOT EXISTS context_budget_settings (
  key text PRIMARY KEY,
  value text NOT NULL,
  updated_at text NOT NULL
);
CREATE TABLE IF NOT EXISTS context_budget_snapshots (
  day text NOT NULL,
  workspace_id text NOT NULL,
  agent_id text NOT NULL,
  part text NOT NULL,
  tokens integer NOT NULL,
  PRIMARY KEY (day, workspace_id, agent_id, part)
);
CREATE INDEX IF NOT EXISTS context_budget_snapshots_workspace ON context_budget_snapshots (workspace_id, day);
CREATE TABLE IF NOT EXISTS context_budget_cache (
  workspace_id text PRIMARY KEY,
  fingerprint text NOT NULL,
  computed_at text NOT NULL,
  payload_json text NOT NULL
);
CREATE TABLE IF NOT EXISTS speckit_flow_defaults (
  node_key text PRIMARY KEY,
  enabled text NOT NULL CHECK (enabled IN ('on', 'off')),
  updated_at text NOT NULL
);
CREATE TABLE IF NOT EXISTS speckit_flow_overrides (
  workspace_id text NOT NULL,
  feature_id text NOT NULL,
  node_key text NOT NULL,
  enabled text NOT NULL CHECK (enabled IN ('on', 'off')),
  updated_at text NOT NULL,
  PRIMARY KEY (workspace_id, feature_id, node_key)
);
CREATE TABLE IF NOT EXISTS speckit_flow_assignments (
  workspace_id text NOT NULL,
  feature_id text NOT NULL,
  node_key text NOT NULL,
  agent_id text NOT NULL,
  updated_at text NOT NULL,
  PRIMARY KEY (workspace_id, feature_id, node_key)
);
CREATE TABLE IF NOT EXISTS session_usage (
  session_id text NOT NULL,
  agent_id text NOT NULL,
  model text,
  turn_seq integer,
  input_tokens integer,
  output_tokens integer,
  cached_tokens integer,
  ts text NOT NULL,
  source text NOT NULL
);
CREATE INDEX IF NOT EXISTS session_usage_session ON session_usage (session_id);
CREATE INDEX IF NOT EXISTS session_usage_ts ON session_usage (ts);
`;

/** Columns added after the first release. CREATE TABLE IF NOT EXISTS cannot add them to an existing table. */
const COLUMN_UPGRADES: { table: string; column: string; ddl: string }[] = [
  { table: 'agent_sessions', column: 'parent_native_id', ddl: 'ALTER TABLE agent_sessions ADD COLUMN parent_native_id text' },
  { table: 'agent_sessions', column: 'subagent_label', ddl: 'ALTER TABLE agent_sessions ADD COLUMN subagent_label text' },
  { table: 'agent_sessions', column: 'tokens_input', ddl: 'ALTER TABLE agent_sessions ADD COLUMN tokens_input integer' },
  { table: 'agent_sessions', column: 'tokens_output', ddl: 'ALTER TABLE agent_sessions ADD COLUMN tokens_output integer' },
  { table: 'agent_sessions', column: 'tokens_cache_read', ddl: 'ALTER TABLE agent_sessions ADD COLUMN tokens_cache_read integer' },
  { table: 'agent_sessions', column: 'tokens_cache_write', ddl: 'ALTER TABLE agent_sessions ADD COLUMN tokens_cache_write integer' },
  { table: 'agent_sessions', column: 'tokens_reasoning', ddl: 'ALTER TABLE agent_sessions ADD COLUMN tokens_reasoning integer' },
  { table: 'agent_sessions', column: 'usage_checked_at', ddl: 'ALTER TABLE agent_sessions ADD COLUMN usage_checked_at text' },
  // Cost an ACP agent reported with `usage_update` (the running total of the session). Null: the agent never reported one.
  { table: 'agent_sessions', column: 'cost_amount', ddl: 'ALTER TABLE agent_sessions ADD COLUMN cost_amount real' },
  { table: 'agent_sessions', column: 'cost_currency', ddl: 'ALTER TABLE agent_sessions ADD COLUMN cost_currency text' },
  { table: 'workspaces', column: 'gateway_mode', ddl: "ALTER TABLE workspaces ADD COLUMN gateway_mode text NOT NULL DEFAULT 'off'" },
  { table: 'workspaces', column: 'gateway_stubs', ddl: 'ALTER TABLE workspaces ADD COLUMN gateway_stubs integer NOT NULL DEFAULT 1' },
  { table: 'workspaces', column: 'gateway_entries', ddl: 'ALTER TABLE workspaces ADD COLUMN gateway_entries text' },
  { table: 'workspaces', column: 'gateway_line', ddl: 'ALTER TABLE workspaces ADD COLUMN gateway_line text' },
  { table: 'mcp_calls', column: 'result_tokens', ddl: 'ALTER TABLE mcp_calls ADD COLUMN result_tokens integer' },
  { table: 'workspaces', column: 'disabled_at', ddl: 'ALTER TABLE workspaces ADD COLUMN disabled_at text' },
  { table: 'workspaces', column: 'project_only', ddl: 'ALTER TABLE workspaces ADD COLUMN project_only integer NOT NULL DEFAULT 0' },
  { table: 'workspaces', column: 'project_keep', ddl: 'ALTER TABLE workspaces ADD COLUMN project_keep text' },
  { table: 'agent_sessions', column: 'source', ddl: 'ALTER TABLE agent_sessions ADD COLUMN source text' },
  { table: 'agent_sessions', column: 'origin_path', ddl: 'ALTER TABLE agent_sessions ADD COLUMN origin_path text' },
  { table: 'agent_sessions', column: 'title', ddl: 'ALTER TABLE agent_sessions ADD COLUMN title text' },
  { table: 'agent_sessions', column: 'imported_at', ddl: 'ALTER TABLE agent_sessions ADD COLUMN imported_at text' },
  { table: 'agent_sessions', column: 'worktree_path', ddl: 'ALTER TABLE agent_sessions ADD COLUMN worktree_path text' },
  { table: 'agent_sessions', column: 'base_ref', ddl: 'ALTER TABLE agent_sessions ADD COLUMN base_ref text' },
  { table: 'agent_sessions', column: 'base_sha', ddl: 'ALTER TABLE agent_sessions ADD COLUMN base_sha text' },
  { table: 'agent_sessions', column: 'start_sha', ddl: 'ALTER TABLE agent_sessions ADD COLUMN start_sha text' },
  { table: 'agent_sessions', column: 'start_dirty_json', ddl: 'ALTER TABLE agent_sessions ADD COLUMN start_dirty_json text' },
  {
    table: 'agent_sessions',
    column: 'worktree_state',
    ddl: "ALTER TABLE agent_sessions ADD COLUMN worktree_state text CHECK (worktree_state IS NULL OR worktree_state IN ('active', 'merged', 'discarded', 'kept'))",
  },
  // Multi-agent sessions: who wrote an event, and which agent asked for a permission card.
  { table: 'agent_events', column: 'agent_id', ddl: 'ALTER TABLE agent_events ADD COLUMN agent_id text' },
  { table: 'acp_permissions', column: 'agent_id', ddl: 'ALTER TABLE acp_permissions ADD COLUMN agent_id text' },
  // Nested sessions: how many parents a child session has (a main session is 0).
  { table: 'agent_sessions', column: 'depth', ddl: 'ALTER TABLE agent_sessions ADD COLUMN depth integer NOT NULL DEFAULT 0' },
  { table: 'agent_sessions', column: 'parent_session_id', ddl: 'ALTER TABLE agent_sessions ADD COLUMN parent_session_id text' },
  {
    table: 'agent_sessions',
    column: 'kind',
    ddl: "ALTER TABLE agent_sessions ADD COLUMN kind text NOT NULL DEFAULT 'main' CHECK (kind IN ('main', 'side', 'child'))",
  },
  // Archive: the Agents list hides the session; every other page keeps it.
  { table: 'agent_sessions', column: 'archived_at', ddl: 'ALTER TABLE agent_sessions ADD COLUMN archived_at text' },
  { table: 'drift_events', column: 'session_id', ddl: 'ALTER TABLE drift_events ADD COLUMN session_id text' },
  { table: 'memories', column: 'stale_ack_at', ddl: 'ALTER TABLE memories ADD COLUMN stale_ack_at text' },
  { table: 'memory_extract_runs', column: 'tool', ddl: 'ALTER TABLE memory_extract_runs ADD COLUMN tool text' },
  { table: 'memory_extract_runs', column: 'workspace_id', ddl: 'ALTER TABLE memory_extract_runs ADD COLUMN workspace_id text' },
  { table: 'memory_extract_runs', column: 'items', ddl: 'ALTER TABLE memory_extract_runs ADD COLUMN items integer' },
  { table: 'memory_extract_runs', column: 'input_bytes', ddl: 'ALTER TABLE memory_extract_runs ADD COLUMN input_bytes integer' },
  { table: 'memory_extract_runs', column: 'duration_ms', ddl: 'ALTER TABLE memory_extract_runs ADD COLUMN duration_ms integer' },
  {
    table: 'memory_settings',
    column: 'vectors',
    ddl: "ALTER TABLE memory_settings ADD COLUMN vectors text CHECK (vectors IS NULL OR vectors IN ('on', 'off'))",
  },
  {
    table: 'memory_settings',
    column: 'confirmed_only',
    ddl: "ALTER TABLE memory_settings ADD COLUMN confirmed_only text CHECK (confirmed_only IS NULL OR confirmed_only IN ('on', 'off'))",
  },
  {
    table: 'memory_settings',
    column: 'auto_review',
    ddl: "ALTER TABLE memory_settings ADD COLUMN auto_review text CHECK (auto_review IS NULL OR auto_review IN ('off', 'tag', 'apply'))",
  },
  { table: 'memory_settings', column: 'review_daily_limit', ddl: 'ALTER TABLE memory_settings ADD COLUMN review_daily_limit integer' },
  { table: 'memory_promotions', column: 'draft_on', ddl: 'ALTER TABLE memory_promotions ADD COLUMN draft_on integer NOT NULL DEFAULT 0' },
  {
    table: 'memory_promotions',
    column: 'archived_by_promotion',
    ddl: 'ALTER TABLE memory_promotions ADD COLUMN archived_by_promotion integer NOT NULL DEFAULT 0',
  },
  { table: 'memory_extract_runs', column: 'trigger', ddl: 'ALTER TABLE memory_extract_runs ADD COLUMN trigger text' },
  {
    table: 'handoff_settings',
    column: 'summarize_tool',
    ddl: "ALTER TABLE handoff_settings ADD COLUMN summarize_tool text CHECK (summarize_tool IS NULL OR summarize_tool IN ('kiro', 'cursor', 'off'))",
  },
  // Team mode: whether child sessions must start with a role, and which role/position a session runs as.
  {
    table: 'workspaces',
    column: 'team_mode',
    ddl: "ALTER TABLE workspaces ADD COLUMN team_mode text NOT NULL DEFAULT 'off' CHECK (team_mode IN ('off', 'on'))",
  },
  { table: 'workspaces', column: 'team_id', ddl: 'ALTER TABLE workspaces ADD COLUMN team_id text' },
  { table: 'agent_sessions', column: 'team_role', ddl: 'ALTER TABLE agent_sessions ADD COLUMN team_role text' },
  { table: 'agent_sessions', column: 'team_position', ddl: 'ALTER TABLE agent_sessions ADD COLUMN team_position text' },
  // Watchdog actions: what ACC may do to a flagged session it hosts.
  {
    table: 'workspaces',
    column: 'watchdog_actions',
    ddl: "ALTER TABLE workspaces ADD COLUMN watchdog_actions text NOT NULL DEFAULT 'off' CHECK (watchdog_actions IN ('off', 'nudge', 'nudge-then-stop'))",
  },
];

function upgradeColumns(sqlite: DatabaseSync): void {
  for (const upgrade of COLUMN_UPGRADES) {
    const columns = sqlite.prepare(`PRAGMA table_info(${upgrade.table})`).all() as { name: string }[];
    if (!columns.some((column) => column.name === upgrade.column)) sqlite.exec(upgrade.ddl);
  }
}

/** Report missing incremental columns without modifying the database. */
export function missingSchemaUpgradeColumns(sqlite: DatabaseSync): string[] {
  const tables = new Map<string, Set<string>>();
  return COLUMN_UPGRADES.filter(({ table, column }) => {
    let columns = tables.get(table);
    if (!columns) {
      columns = new Set((sqlite.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((row) => row.name));
      tables.set(table, columns);
    }
    return !columns.has(column);
  }).map(({ table, column }) => `${table}.${column}`);
}

/**
 * Authoritative schema version of an open database: the bundled definition fingerprint, or a
 * marked "incomplete" value when incremental columns are missing. Never modifies the database.
 */
export function databaseSchemaVersion(sqlite: DatabaseSync): string {
  const missing = missingSchemaUpgradeColumns(sqlite);
  const fingerprint = schemaDefinitionFingerprint();
  return missing.length === 0 ? fingerprint : `${fingerprint}:incomplete`;
}

/** Identifies the bundled base schema definitions; this does not inspect a database. */
export function schemaDefinitionFingerprint(): string {
  return createHash('sha256')
    .update(JSON.stringify([MIGRATION, MEMORY_DDL, GATEWAY_DDL, CORRECTIONS_DDL, AUDIT_DDL, COLUMN_UPGRADES]))
    .digest('hex');
}

export type AccDatabase = SqliteRemoteDatabase<typeof schema> & { $sqlite: DatabaseSync };

export interface OpenDatabaseOptions {
  /**
   * Create and upgrade the schema and run data migrations (default true). With `false` the open
   * writes nothing: no folder creation, no DDL, no pragma that changes the file, no migrations, no
   * permission changes, and the sqlite-vec extension is not loaded (vector search reports "not ready").
   */
  migrate?: boolean;
  /** Open the file read-only (default false). Requires an existing file and cannot be `:memory:`. */
  readOnly?: boolean;
}

export function openDatabase(file: string, options: OpenDatabaseOptions = {}): AccDatabase {
  const migrate = options.migrate ?? true;
  const readOnly = options.readOnly ?? false;
  if (readOnly && file === ':memory:') throw new Error('A read-only database cannot be :memory:');
  if (migrate && readOnly) throw new Error('A read-only database cannot be migrated; pass migrate: false');
  if (migrate && file !== ':memory:') {
    const dir = path.dirname(file);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    try {
      chmodSync(dir, 0o700);
    } catch {
      // Windows has no Unix modes, or the folder is not ours to change.
    }
  }
  const sqlite = new DatabaseSync(file, { allowExtension: migrate, readOnly });
  try {
    // First, so the statements below wait for another process that holds the file instead of failing with "database is locked".
    sqlite.exec('PRAGMA busy_timeout = 3000;');
    if (migrate) {
      // Only takes effect on a new file; lets prune hand space back with incremental_vacuum.
      sqlite.exec('PRAGMA auto_vacuum = INCREMENTAL;');
      sqlite.exec('PRAGMA journal_mode = WAL;');
      assertFts5(sqlite);
      sqlite.exec(MIGRATION);
      // Earlier releases constrained both columns. Preserve their on-demand rows.
      if (sqlite.prepare("SELECT 1 FROM sqlite_master WHERE name='workspace_load_overrides' AND sql NOT LIKE '%pinned%'").get()) {
        sqlite.exec('BEGIN IMMEDIATE');
        try {
          sqlite.exec(`ALTER TABLE workspace_load_overrides RENAME TO old_load;
       CREATE TABLE workspace_load_overrides (
  workspace_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('rule', 'skill','agent','mcp')),
  artifact_id text NOT NULL,
  mode text NOT NULL CHECK (mode IN ('on-demand','pinned')),
  updated_at text NOT NULL,
  PRIMARY KEY (workspace_id, kind, artifact_id)
);
       INSERT INTO workspace_load_overrides SELECT * FROM old_load;
       DROP TABLE old_load; COMMIT;`);
        } catch (error) {
          sqlite.exec('ROLLBACK');
          throw error;
        }
      }
      sqlite.exec(MEMORY_DDL);
      sqlite.exec(GATEWAY_DDL);
      sqlite.exec(CORRECTIONS_DDL);
      sqlite.exec(AUDIT_DDL);
      upgradeColumns(sqlite);
      // Needs the memory tables above. A failure leaves vectors off and search on BM25.
      loadVectorExtension(sqlite);
      if (file !== ':memory:') {
        runDataMigrations(sqlite);
        tightenPermissions(file);
      }
    }
  } catch (error) {
    sqlite.close();
    throw error;
  }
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
