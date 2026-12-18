import type { AccDatabase } from '../client.js';
import { foldStroke, keywords, trimmed } from '../registry/search.js';

/*
 * Catalog of the tools of gateway MCP servers (docs/design/tool-gateway.md §5.2). The MCP process lists a server once
 * (through its warm pool), stores the answer here and answers `find_mcp` from it, so a search starts no process.
 */

export interface GatewayServerRow {
  serverId: string;
  source: string;
  configHash: string;
  serverVersion: string | null;
  listedAt: string | null;
  lastError: string | null;
  toolCount: number;
  descriptorTokens: number;
}

export interface GatewayToolInput {
  tool: string;
  title?: string | undefined;
  description?: string | undefined;
  inputSchema: unknown;
  annotations?: unknown;
  /** Tokens the tool costs when it is listed natively: name, description and input schema. */
  tokens: number;
}

export interface GatewayToolRow {
  serverId: string;
  tool: string;
  title: string | null;
  description: string;
  inputSchema: unknown;
  annotations: Record<string, unknown> | null;
  tokens: number;
  /** Text around the match, empty when the row was listed without a query. */
  snippet: string;
}

export interface GatewayServerInput {
  serverId: string;
  source: string;
  configHash: string;
  serverVersion?: string | undefined;
}

/** `lastError` is stored redacted by the caller; this only caps it. */
export const GATEWAY_ERROR_MAX = 300;

interface ServerRaw {
  server_id: string;
  source: string;
  config_hash: string;
  server_version: string | null;
  listed_at: string | null;
  last_error: string | null;
  tool_count: number;
  descriptor_tokens: number;
}

const serverOf = (row: ServerRaw): GatewayServerRow => ({
  serverId: row.server_id,
  source: row.source,
  configHash: row.config_hash,
  serverVersion: row.server_version,
  listedAt: row.listed_at,
  lastError: row.last_error,
  toolCount: row.tool_count,
  descriptorTokens: row.descriptor_tokens,
});

export function readGatewayServer(db: AccDatabase, serverId: string): GatewayServerRow | null {
  const row = db.$sqlite.prepare('SELECT * FROM gateway_servers WHERE server_id = ?').get(serverId) as ServerRaw | undefined;
  return row ? serverOf(row) : null;
}

export function readGatewayServers(db: AccDatabase): GatewayServerRow[] {
  return (db.$sqlite.prepare('SELECT * FROM gateway_servers ORDER BY server_id').all() as unknown as ServerRaw[]).map(serverOf);
}

/** What each listed server costs when its tool list is native (`server id -> tokens`). Servers never listed are absent. */
export function readGatewayServerTokens(db: AccDatabase): Record<string, number> {
  const rows = db.$sqlite.prepare('SELECT server_id, descriptor_tokens FROM gateway_servers WHERE listed_at IS NOT NULL').all() as {
    server_id: string;
    descriptor_tokens: number;
  }[];
  return Object.fromEntries(rows.map((row) => [row.server_id, row.descriptor_tokens]));
}

/** `get_design_context` and `createPullRequest` also match on their words. */
function splitName(name: string): string {
  return name.replace(/([a-z0-9])([A-Z])/g, '$1 $2');
}

/**
 * Store a successful `tools/list`: the rows of the server are replaced and `last_error` is cleared. All in one
 * transaction, so a reader sees the old list or the new one.
 */
export function replaceGatewayCatalog(db: AccDatabase, server: GatewayServerInput, tools: GatewayToolInput[], now = new Date()): void {
  const sqlite = db.$sqlite;
  sqlite.exec('BEGIN IMMEDIATE');
  try {
    removeRows(db, server.serverId);
    const insert = sqlite.prepare(
      'INSERT INTO gateway_tools (server_id, tool, title, description, input_schema_json, annotations_json, tokens) VALUES (?, ?, ?, ?, ?, ?, ?)'
    );
    // The FTS row takes the rowid of its `gateway_tools` row, so a hit maps back to the tool without parsing the folded text.
    const index = sqlite.prepare('INSERT INTO gateway_tools_fts (rowid, server_id, tool, title, description) VALUES (?, ?, ?, ?, ?)');
    let total = 0;
    const seen = new Set<string>();
    for (const item of tools) {
      if (seen.has(item.tool)) continue;
      seen.add(item.tool);
      total += item.tokens;
      const description = item.description ?? '';
      const stored = insert.run(
        server.serverId,
        item.tool,
        item.title ?? null,
        description,
        JSON.stringify(item.inputSchema ?? { type: 'object' }),
        item.annotations === undefined || item.annotations === null ? null : JSON.stringify(item.annotations),
        item.tokens
      );
      index.run(
        stored.lastInsertRowid,
        server.serverId,
        foldStroke(`${item.tool} ${splitName(item.tool)}`),
        foldStroke(item.title ?? ''),
        foldStroke(description)
      );
    }
    sqlite
      .prepare(
        `INSERT INTO gateway_servers (server_id, source, config_hash, server_version, listed_at, last_error, tool_count, descriptor_tokens)
         VALUES (?, ?, ?, ?, ?, NULL, ?, ?)
         ON CONFLICT (server_id) DO UPDATE SET source = excluded.source, config_hash = excluded.config_hash,
           server_version = excluded.server_version, listed_at = excluded.listed_at, last_error = NULL,
           tool_count = excluded.tool_count, descriptor_tokens = excluded.descriptor_tokens`
      )
      .run(server.serverId, server.source, server.configHash, server.serverVersion ?? null, now.toISOString(), seen.size, total);
    sqlite.exec('COMMIT');
  } catch (error) {
    sqlite.exec('ROLLBACK');
    throw error;
  }
}

function removeRows(db: AccDatabase, serverId: string): void {
  db.$sqlite.prepare('DELETE FROM gateway_tools_fts WHERE rowid IN (SELECT rowid FROM gateway_tools WHERE server_id = ?)').run(serverId);
  db.$sqlite.prepare('DELETE FROM gateway_tools WHERE server_id = ?').run(serverId);
}

/** A failed listing: the last good rows stay, only `last_error` (and the config hash, for a new server) is written. */
export function recordGatewayError(db: AccDatabase, server: GatewayServerInput, error: string): void {
  const text = error.length > GATEWAY_ERROR_MAX ? error.slice(0, GATEWAY_ERROR_MAX) : error;
  db.$sqlite
    .prepare(
      `INSERT INTO gateway_servers (server_id, source, config_hash, last_error) VALUES (?, ?, ?, ?)
       ON CONFLICT (server_id) DO UPDATE SET last_error = excluded.last_error`
    )
    .run(server.serverId, server.source, server.configHash, text);
}

/** Drop the rows of servers that are no longer served. */
export function removeGatewayServer(db: AccDatabase, serverId: string): void {
  removeRows(db, serverId);
  db.$sqlite.prepare('DELETE FROM gateway_servers WHERE server_id = ?').run(serverId);
}

interface ToolRaw {
  server_id: string;
  tool: string;
  title: string | null;
  description: string;
  input_schema_json: string;
  annotations_json: string | null;
  tokens: number;
}

function parseJson(text: string | null): unknown {
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function toolOf(row: ToolRaw, snippet: string): GatewayToolRow {
  const annotations = parseJson(row.annotations_json);
  return {
    serverId: row.server_id,
    tool: row.tool,
    title: row.title,
    description: row.description,
    inputSchema: parseJson(row.input_schema_json) ?? { type: 'object' },
    annotations: annotations && typeof annotations === 'object' && !Array.isArray(annotations) ? (annotations as Record<string, unknown>) : null,
    tokens: row.tokens,
    snippet,
  };
}

export interface GatewaySearchOptions {
  /** Only these servers. An empty list matches nothing. */
  serverIds: string[];
  /** Default 20. */
  limit?: number;
}

/**
 * Tools whose words match `query` (accents ignored, `đ` as `d`, every word a prefix, like the registry search). An empty
 * query lists the tools of the servers by server and name.
 */
export function searchGatewayCatalog(db: AccDatabase, query: string, options: GatewaySearchOptions): GatewayToolRow[] {
  const limit = Math.max(1, Math.min(options.limit ?? 20, 100));
  if (options.serverIds.length === 0) return [];
  const marks = options.serverIds.map(() => '?').join(', ');
  const sqlite = db.$sqlite;
  const terms = keywords(query);
  if (query.trim() !== '' && terms.length === 0) return [];
  if (terms.length === 0) {
    const rows = sqlite
      .prepare(`SELECT * FROM gateway_tools WHERE server_id IN (${marks}) ORDER BY server_id, tool LIMIT ?`)
      .all(...options.serverIds, limit) as unknown as ToolRaw[];
    return rows.map((row) => toolOf(row, ''));
  }
  const match = terms.map((term) => `"${term}"*`).join(' ');
  const hits = sqlite
    .prepare(
      `SELECT rowid AS id, snippet(gateway_tools_fts, 3, '', '', '…', 30) AS snippet FROM gateway_tools_fts
       WHERE gateway_tools_fts MATCH ? AND server_id IN (${marks}) ORDER BY rank LIMIT ?`
    )
    .all(match, ...options.serverIds, limit) as unknown as { id: number; snippet: string }[];
  const get = sqlite.prepare('SELECT * FROM gateway_tools WHERE rowid = ?');
  const result: GatewayToolRow[] = [];
  for (const hit of hits) {
    const row = get.get(hit.id) as unknown as ToolRaw | undefined;
    if (!row) continue;
    result.push(toolOf(row, trimmed(hit.snippet)));
  }
  return result;
}

/** One tool of the catalog, or null. */
export function readGatewayTool(db: AccDatabase, serverId: string, tool: string): GatewayToolRow | null {
  const row = db.$sqlite.prepare('SELECT * FROM gateway_tools WHERE server_id = ? AND tool = ?').get(serverId, tool) as ToolRaw | undefined;
  return row ? toolOf(row, '') : null;
}
