import type { DatabaseSync } from 'node:sqlite';

/**
 * Memory layer tables. Created with the rest of the schema when the database opens.
 *
 * `memory_vec` (sqlite-vec) is created by `loadVectorExtension` when the extension loads; `memory_embeddings` below records what
 * was embedded and works without it.
 * `memory_fts` is an external-content-less FTS5 table whose rowid is the rowid of the `memories` row. The text is stored
 * folded (lowercase, no diacritics, `đ` as `d`) so Vietnamese with and without accents matches.
 */
export const MEMORY_DDL = `
CREATE TABLE IF NOT EXISTS memories (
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
CREATE INDEX IF NOT EXISTS memories_status_updated ON memories (status, updated_at);
CREATE INDEX IF NOT EXISTS memories_workspace ON memories (origin_workspace, status);
CREATE INDEX IF NOT EXISTS memories_norm ON memories (text_norm, type);
CREATE TABLE IF NOT EXISTS memory_versions (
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
CREATE TABLE IF NOT EXISTS memory_sources (
  id integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  memory_id text NOT NULL,
  session_id text,
  turn_index integer,
  event_id text,
  method text NOT NULL,
  expired integer NOT NULL DEFAULT 0,
  created_at text NOT NULL
);
CREATE INDEX IF NOT EXISTS memory_sources_memory ON memory_sources (memory_id);
CREATE INDEX IF NOT EXISTS memory_sources_session ON memory_sources (session_id);
CREATE TABLE IF NOT EXISTS memory_recalls (
  id integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  memory_id text NOT NULL,
  session_id text,
  path text NOT NULL,
  rank integer,
  score real,
  created_at text NOT NULL
);
CREATE INDEX IF NOT EXISTS memory_recalls_memory ON memory_recalls (memory_id, created_at);
CREATE INDEX IF NOT EXISTS memory_recalls_created ON memory_recalls (created_at);
CREATE VIRTUAL TABLE IF NOT EXISTS memory_fts USING fts5(text, entities, tokenize = 'unicode61 remove_diacritics 2');
CREATE TABLE IF NOT EXISTS memory_entities (
  id text PRIMARY KEY NOT NULL,
  kind text NOT NULL,
  name text NOT NULL,
  workspace text NOT NULL,
  meta_json text
);
CREATE INDEX IF NOT EXISTS memory_entities_workspace ON memory_entities (workspace, kind);
CREATE TABLE IF NOT EXISTS memory_edges (
  src text NOT NULL,
  dst text NOT NULL,
  kind text NOT NULL,
  PRIMARY KEY (src, dst, kind)
);
CREATE TABLE IF NOT EXISTS memory_entity_links (
  memory_id text NOT NULL,
  entity_id text NOT NULL,
  PRIMARY KEY (memory_id, entity_id)
);
CREATE INDEX IF NOT EXISTS memory_entity_links_entity ON memory_entity_links (entity_id);
CREATE TABLE IF NOT EXISTS project_profiles (
  workspace text PRIMARY KEY NOT NULL,
  auto_json text NOT NULL,
  summary text NOT NULL,
  manual_summary text,
  updated_at text NOT NULL
);
CREATE TABLE IF NOT EXISTS memory_extract_runs (
  id integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  session_id text NOT NULL,
  last_event_id text,
  method text NOT NULL,
  status text NOT NULL,
  error text,
  created_at text NOT NULL,
  tool text,
  workspace_id text,
  items integer,
  input_bytes integer,
  duration_ms integer,
  trigger text
);
CREATE INDEX IF NOT EXISTS memory_extract_runs_session ON memory_extract_runs (session_id, id);
CREATE TABLE IF NOT EXISTS memory_conflicts (
  id integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  new_id text NOT NULL,
  old_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('contradiction', 'replace', 'review')),
  verdict text,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
  reason text,
  created_at text NOT NULL,
  resolved_at text,
  UNIQUE (new_id, old_id)
);
CREATE INDEX IF NOT EXISTS memory_conflicts_status ON memory_conflicts (status, created_at);
CREATE TABLE IF NOT EXISTS memory_promotions (
  memory_id text PRIMARY KEY NOT NULL,
  status text NOT NULL CHECK (status IN ('promoted', 'dismissed')),
  kind text CHECK (kind IS NULL OR kind IN ('rule', 'skill')),
  artifact_id text,
  artifact_path text,
  sessions integer,
  created_at text NOT NULL,
  draft_on integer NOT NULL DEFAULT 0,
  archived_by_promotion integer NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS memory_llm_review (
  memory_id text PRIMARY KEY NOT NULL,
  tag text NOT NULL CHECK (tag IN ('keep', 'merge', 'rewrite', 'reject')),
  reason text NOT NULL,
  confidence real NOT NULL,
  target_id text,
  proposed_text text,
  tool text NOT NULL,
  memory_version integer NOT NULL,
  reviewed_at text NOT NULL,
  applied_at text
);
CREATE INDEX IF NOT EXISTS memory_llm_review_tag ON memory_llm_review (tag);
CREATE TABLE IF NOT EXISTS home_memories (
  home_id text NOT NULL,
  line_key text NOT NULL,
  target_workspace text NOT NULL,
  memory_id text NOT NULL,
  created_at text NOT NULL,
  PRIMARY KEY (home_id, line_key, target_workspace)
);
CREATE INDEX IF NOT EXISTS home_memories_memory ON home_memories (memory_id);
CREATE TABLE IF NOT EXISTS memory_settings (
  workspace_id text PRIMARY KEY NOT NULL,
  enabled text CHECK (enabled IS NULL OR enabled IN ('on', 'off')),
  inject text CHECK (inject IS NULL OR inject IN ('on', 'off')),
  llm_provider text CHECK (llm_provider IS NULL OR llm_provider IN ('kiro', 'cursor', 'off')),
  daily_llm_limit integer,
  vectors text CHECK (vectors IS NULL OR vectors IN ('on', 'off')),
  confirmed_only text CHECK (confirmed_only IS NULL OR confirmed_only IN ('on', 'off')),
  auto_review text CHECK (auto_review IS NULL OR auto_review IN ('off', 'tag', 'apply')),
  review_daily_limit integer,
  updated_at text NOT NULL
);
CREATE TABLE IF NOT EXISTS memory_embeddings (
  memory_id text PRIMARY KEY NOT NULL,
  model text NOT NULL,
  text_norm text NOT NULL,
  embedded_at text NOT NULL
);
CREATE TABLE IF NOT EXISTS memory_vector_meta (
  key text PRIMARY KEY NOT NULL,
  value text,
  updated_at text NOT NULL
);
`;

export const FTS5_ERROR =
  'ACC needs a Node build whose SQLite has FTS5 (Node 22.16 or newer; Node 22.13 to 22.15 lack it). Upgrade Node and run the command again.';

/** Throws a clear error when `node:sqlite` was built without FTS5 (Node 22.13 to 22.15). */
export function assertFts5(sqlite: DatabaseSync): void {
  try {
    sqlite.exec('CREATE VIRTUAL TABLE temp.acc_fts5_probe USING fts5(a)');
    sqlite.exec('DROP TABLE temp.acc_fts5_probe');
  } catch {
    throw new Error(`${FTS5_ERROR} Running Node ${process.versions.node}.`);
  }
}
