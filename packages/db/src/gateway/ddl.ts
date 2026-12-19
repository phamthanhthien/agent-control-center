/**
 * Tool gateway catalog (docs/design/tool-gateway.md §5.2). `gateway_servers` and `gateway_tools` are plain tables;
 * `gateway_tools_fts` is a standalone FTS5 table keyed by `(server_id, tool)` in its own columns, so it needs FTS5 and
 * is created with the other FTS tables when the database opens. All three are caches: dropping them loses nothing the
 * next `find_mcp` cannot list again. The separate gateway_calls audit is durable session history.
 */
export const GATEWAY_DDL = `
CREATE TABLE IF NOT EXISTS gateway_calls (
  id TEXT PRIMARY KEY,
  ts TEXT NOT NULL,
  workspace_id TEXT,
  session_id TEXT,            -- ACC_SESSION_ID, else latestActiveSession() for the client's tool
  client_name TEXT,
  server_id TEXT NOT NULL,
  tool TEXT NOT NULL,
  access TEXT NOT NULL,       -- read | write | destructive
  decision TEXT NOT NULL,     -- allow | ask | deny
  decided_by TEXT NOT NULL,   -- policy | session | elicitation | card | timeout | no-approver
  permission_id TEXT,         -- acp_permissions.id when a card was used
  args_summary TEXT,          -- §8.4, only when the content switch is on for the workspace
  duration_ms INTEGER,
  is_error INTEGER NOT NULL DEFAULT 0,
  result_tokens INTEGER
);
CREATE INDEX IF NOT EXISTS gateway_calls_session ON gateway_calls (session_id, ts);
CREATE INDEX IF NOT EXISTS gateway_calls_server ON gateway_calls (server_id, tool, ts);

CREATE TABLE IF NOT EXISTS gateway_servers (
  server_id text PRIMARY KEY NOT NULL,
  source text NOT NULL,
  config_hash text NOT NULL,
  server_version text,
  listed_at text,
  last_error text,
  tool_count integer NOT NULL DEFAULT 0,
  descriptor_tokens integer NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS gateway_tools (
  server_id text NOT NULL,
  tool text NOT NULL,
  title text,
  description text NOT NULL,
  input_schema_json text NOT NULL,
  annotations_json text,
  tokens integer NOT NULL,
  PRIMARY KEY (server_id, tool)
);
CREATE VIRTUAL TABLE IF NOT EXISTS gateway_tools_fts USING fts5(server_id, tool, title, description, tokenize = 'unicode61 remove_diacritics 2');
`;
