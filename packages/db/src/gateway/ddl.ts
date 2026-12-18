/**
 * Tool gateway catalog (docs/design/tool-gateway.md §5.2). `gateway_servers` and `gateway_tools` are plain tables;
 * `gateway_tools_fts` is a standalone FTS5 table keyed by `(server_id, tool)` in its own columns, so it needs FTS5 and
 * is created with the other FTS tables when the database opens. All three are caches: dropping them loses nothing the
 * next `find_mcp` cannot list again.
 */
export const GATEWAY_DDL = `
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
