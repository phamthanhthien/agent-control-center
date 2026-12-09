CREATE TABLE workspaces (
  id text PRIMARY KEY NOT NULL,
  path text NOT NULL,
  profile_id text,
  delivery text NOT NULL,
  content_mode text NOT NULL,
  updated_at text NOT NULL,
  disabled_at text
);
CREATE TABLE sync_runs (
  id text PRIMARY KEY NOT NULL,
  workspace_id text NOT NULL,
  machine_id text NOT NULL,
  rules_version text NOT NULL,
  content_mode text NOT NULL,
  result text NOT NULL,
  started_at text NOT NULL,
  finished_at text
);
CREATE TABLE managed_files (
  workspace_id text NOT NULL,
  path text NOT NULL,
  target_id text NOT NULL,
  sync_run_id text NOT NULL,
  scope text NOT NULL,
  hash text NOT NULL,
  status text NOT NULL,
  PRIMARY KEY (workspace_id, path)
);
CREATE TABLE drift_events (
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
CREATE TABLE agent_sessions (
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
, parent_native_id text, subagent_label text, tokens_input integer, tokens_output integer, tokens_cache_read integer, tokens_cache_write integer, tokens_reasoning integer, usage_checked_at text, worktree_path text, base_ref text, base_sha text, start_sha text, start_dirty_json text, worktree_state text CHECK (worktree_state IS NULL OR worktree_state IN ('active', 'merged', 'discarded', 'kept')), parent_session_id text, kind text NOT NULL DEFAULT 'main' CHECK (kind IN ('main', 'side', 'child')));
CREATE UNIQUE INDEX agent_sessions_native ON agent_sessions (target_id, machine_id, native_id);
CREATE INDEX agent_sessions_ws_started ON agent_sessions (workspace_id, started_at);
CREATE TABLE agent_events (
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
CREATE INDEX agent_events_session ON agent_events (session_id, seq);
CREATE INDEX agent_events_ts ON agent_events (ts);
CREATE TABLE agent_session_files (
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
CREATE TABLE mcp_calls (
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
CREATE INDEX mcp_calls_ts ON mcp_calls (ts);
CREATE TABLE hook_health (
  target_id text NOT NULL,
  workspace_id text NOT NULL,
  native text NOT NULL,
  last_seen_at text,
  count integer NOT NULL DEFAULT 0,
  p95_ms integer,
  last_problem text,
  PRIMARY KEY (target_id, workspace_id, native)
);
CREATE TABLE artifact_switches (
  id integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  kind text NOT NULL CHECK (kind IN ('rule', 'skill')),
  artifact_id text NOT NULL,
  workspace_id text,
  state text NOT NULL CHECK (state IN ('on', 'off')),
  updated_at text NOT NULL
);
CREATE UNIQUE INDEX artifact_switches_workspace ON artifact_switches (kind, artifact_id, workspace_id);
CREATE UNIQUE INDEX artifact_switches_global ON artifact_switches (kind, artifact_id) WHERE workspace_id IS NULL;
CREATE TABLE artifact_switch_changes (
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
CREATE INDEX artifact_switch_changes_at ON artifact_switch_changes (at);
CREATE TABLE spec_features (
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
CREATE TABLE speckit_installs (
  workspace_id text PRIMARY KEY NOT NULL,
  version text,
  integrations_json text NOT NULL,
  default_integration text,
  extensions_json text NOT NULL,
  indexed_at text NOT NULL
);
CREATE TABLE speckit_skills (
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
CREATE INDEX speckit_skills_name ON speckit_skills (name);
CREATE TABLE agent_content (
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
CREATE INDEX agent_content_session ON agent_content (session_id, ts);
CREATE INDEX agent_content_event ON agent_content (event_id);
CREATE TABLE workspace_content (
  workspace_id text PRIMARY KEY NOT NULL,
  state text NOT NULL CHECK (state IN ('on', 'off')),
  updated_at text NOT NULL
);
CREATE TABLE handoffs (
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
CREATE UNIQUE INDEX handoffs_thread ON handoffs (workspace_id, branch, spec);
CREATE TABLE handoff_sessions (
  handoff_id text NOT NULL,
  session_id text NOT NULL,
  PRIMARY KEY (handoff_id, session_id)
);
CREATE TABLE handoff_cleared (
  workspace_id text NOT NULL,
  branch text NOT NULL,
  cleared_at text NOT NULL,
  PRIMARY KEY (workspace_id, branch)
);
CREATE TABLE handoff_settings (
  workspace_id text PRIMARY KEY NOT NULL,
  enabled text CHECK (enabled IS NULL OR enabled IN ('on', 'off')),
  inject text CHECK (inject IS NULL OR inject IN ('on', 'off')),
  summarize_tool text CHECK (summarize_tool IS NULL OR summarize_tool IN ('kiro', 'cursor', 'off')),
  updated_at text NOT NULL
);
CREATE TABLE acp_permissions (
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
CREATE INDEX acp_permissions_session ON acp_permissions (session_id, requested_at);
CREATE INDEX acp_permissions_status ON acp_permissions (status, requested_at);
CREATE TABLE session_runs (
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
CREATE INDEX session_runs_session ON session_runs (session_id, started_at);
CREATE TABLE workspace_tools (
  workspace_id text NOT NULL,
  tool_id text NOT NULL,
  enabled integer NOT NULL CHECK (enabled IN (0, 1)),
  updated_at text NOT NULL,
  PRIMARY KEY (workspace_id, tool_id)
);
CREATE TABLE speckit_flow_defaults (
  node_key text PRIMARY KEY,
  enabled text NOT NULL CHECK (enabled IN ('on', 'off')),
  updated_at text NOT NULL
);
CREATE TABLE speckit_flow_overrides (
  workspace_id text NOT NULL,
  feature_id text NOT NULL,
  node_key text NOT NULL,
  enabled text NOT NULL CHECK (enabled IN ('on', 'off')),
  updated_at text NOT NULL,
  PRIMARY KEY (workspace_id, feature_id, node_key)
);
CREATE TABLE speckit_flow_assignments (
  workspace_id text NOT NULL,
  feature_id text NOT NULL,
  node_key text NOT NULL,
  agent_id text NOT NULL,
  updated_at text NOT NULL,
  PRIMARY KEY (workspace_id, feature_id, node_key)
);
CREATE TABLE memories (
  id text PRIMARY KEY NOT NULL,
  text text NOT NULL,
  text_norm text NOT NULL,
  type text NOT NULL CHECK (type IN ('decision', 'fix', 'convention', 'lesson', 'fact')),
  scope text NOT NULL CHECK (scope IN ('global', 'repo')),
  origin_workspace text,
  status text NOT NULL CHECK (status IN ('active', 'pending', 'archived', 'superseded', 'forgotten')),
  confidence real NOT NULL,
  strength real NOT NULL DEFAULT 1,
  count integer NOT NULL DEFAULT 1,
  pinned integer NOT NULL DEFAULT 0,
  stale integer NOT NULL DEFAULT 0,
  conflict integer NOT NULL DEFAULT 0,
  version integer NOT NULL DEFAULT 1,
  origin_method text NOT NULL,
  last_used_at text,
  created_at text NOT NULL,
  updated_at text NOT NULL,
  superseded_by text,
  forgotten_at text,
  delete_proposed_at text,
  stale_ack_at text
);
CREATE INDEX memories_status_updated ON memories (status, updated_at);
CREATE INDEX memories_workspace ON memories (origin_workspace, status);
CREATE INDEX memories_norm ON memories (text_norm, type);
CREATE TABLE memory_versions (
  memory_id text NOT NULL,
  version integer NOT NULL,
  text text NOT NULL,
  type text NOT NULL,
  scope text NOT NULL,
  changed_by text NOT NULL CHECK (changed_by IN ('user', 'agent', 'merge', 'llm', 'import', 'rule')),
  reason text,
  created_at text NOT NULL,
  PRIMARY KEY (memory_id, version)
);
CREATE TABLE memory_sources (
  id integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  memory_id text NOT NULL,
  session_id text,
  turn_index integer,
  event_id text,
  method text NOT NULL,
  expired integer NOT NULL DEFAULT 0,
  created_at text NOT NULL
);
CREATE INDEX memory_sources_memory ON memory_sources (memory_id);
CREATE INDEX memory_sources_session ON memory_sources (session_id);
CREATE TABLE memory_recalls (
  id integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  memory_id text NOT NULL,
  session_id text,
  path text NOT NULL,
  rank integer,
  score real,
  created_at text NOT NULL
);
CREATE INDEX memory_recalls_memory ON memory_recalls (memory_id, created_at);
CREATE INDEX memory_recalls_created ON memory_recalls (created_at);
