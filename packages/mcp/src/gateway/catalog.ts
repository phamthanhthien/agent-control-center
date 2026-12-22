import { gatewayDatabase } from './database.js';
import { existsSync } from 'node:fs';
import { heuristicEstimator, type TokenEstimator } from '@acc/core';
import {
  closeDatabase,
  openDatabase,
  readGatewayServers,
  readGatewayTool,
  recordGatewayError,
  replaceGatewayCatalog,
  searchGatewayCatalog,
  type AccDatabase,
  type GatewayServerRow,
  type GatewayToolRow,
} from '@acc/db';
import { redactText } from '@acc/hooks-runtime';
import { serverConfigHash, type Pool } from './pool.js';
import type { GatewayServerDef } from './types.js';

/*
 * The catalog of docs/design/tool-gateway.md §5.2: the tools of every gateway server, listed once and kept in
 * `gateway_servers`, `gateway_tools` and `gateway_tools_fts` of acc.db. `find_mcp` reads it and starts nothing.
 *
 * A server is listed when it has no rows, when its config hash changed, when its list is older than the TTL (in the
 * background, the stale rows answer the current call), when it sends `tools/list_changed`, and on a manual refresh. A
 * server that fails keeps its last good rows and `last_error`.
 */

export const CATALOG_TTL_MS = 24 * 60 * 60_000;
/** A server that failed to list is tried again after this long, not on every search. */
export const RETRY_AFTER_MS = 30_000;

export interface CatalogOptions {
  /** `<ACC_HOME>/acc.db`. When the file does not exist (no `acc init` yet) the catalog lives in memory for this process. */
  file: string;
  ttlMs?: number;
  retryAfterMs?: number;
  now?: () => number;
  estimator?: TokenEstimator;
}

export interface CatalogError {
  server: string;
  error: string;
}

export interface Catalog {
  /** List what is missing, changed or failed (and not tried lately). Never throws: failures come back as `errors`. */
  ensure(defs: GatewayServerDef[], pool: Pool, borrowed?: AccDatabase): Promise<CatalogError[]>;
  /** List one server now, whatever its rows say. Returns the error text, or null. */
  refresh(def: GatewayServerDef, pool: Pool): Promise<string | null>;
  search(serverIds: string[], query: string, limit: number): GatewayToolRow[];
  tool(serverId: string, tool: string, borrowed?: AccDatabase): GatewayToolRow | null;
  servers(): GatewayServerRow[];
  /** Wait for the background refreshes started so far. */
  settled(): Promise<void>;
  close(): void;
}

const messageOf = (error: unknown): string => redactText(error instanceof Error ? error.message : String(error));

export function createCatalog(options: CatalogOptions): Catalog {
  const open = gatewayDatabase(options.file);
  const ttl = options.ttlMs ?? CATALOG_TTL_MS;
  const retryAfter = options.retryAfterMs ?? RETRY_AFTER_MS;
  const now = options.now ?? Date.now;
  const estimator = options.estimator ?? heuristicEstimator;
  let memory: AccDatabase | null = null;
  const inflight = new Map<string, Promise<string | null>>();
  const failedAt = new Map<string, number>();
  const background = new Set<Promise<unknown>>();

  /** Borrow the approval handle for synchronous reads only. Refresh jobs own their handles. */
  function withDb<T>(fn: (db: AccDatabase) => T, borrowed?: AccDatabase): T {
    if (borrowed) return fn(borrowed);
    if (!existsSync(options.file)) {
      memory ??= openDatabase(':memory:');
      return fn(memory);
    }
    const db = open();
    try {
      return fn(db);
    } finally {
      closeDatabase(db);
    }
  }

  const inputOf = (def: GatewayServerDef, hash: string, version?: string) => ({
    serverId: def.id,
    source: def.source,
    configHash: hash,
    serverVersion: version,
  });

  async function listNow(def: GatewayServerDef, pool: Pool): Promise<string | null> {
    const hash = serverConfigHash(def);
    try {
      const listed = await pool.list(def);
      const tools = listed.tools.map((item) => ({
        tool: item.name,
        title: item.title,
        description: item.description,
        inputSchema: item.inputSchema,
        annotations: item.annotations,
        tokens: estimator.estimate(JSON.stringify({ name: item.name, description: item.description ?? '', inputSchema: item.inputSchema })),
      }));
      withDb((db) => replaceGatewayCatalog(db, inputOf(def, hash, listed.version), tools, new Date(now())));
      failedAt.delete(def.id);
      return null;
    } catch (error) {
      const text = messageOf(error);
      failedAt.set(def.id, now());
      try {
        withDb((db) => recordGatewayError(db, inputOf(def, hash), text));
      } catch {
        // The database is the cache; a failure to write it must not hide the listing error.
      }
      return text;
    }
  }

  /** Concurrent listings of one server share one run. */
  function refresh(def: GatewayServerDef, pool: Pool): Promise<string | null> {
    const running = inflight.get(def.id);
    if (running) return running;
    const run = listNow(def, pool).finally(() => inflight.delete(def.id));
    inflight.set(def.id, run);
    return run;
  }

  const catalog: Catalog = {
    refresh,
    async ensure(defs, pool, borrowed) {
      const errors: CatalogError[] = [];
      const known = withDb((db) => new Map(readGatewayServers(db).map((row) => [row.serverId, row])), borrowed);
      await Promise.all(
        defs.map(async (def) => {
          const row = known.get(def.id);
          const listed = Boolean(row?.listedAt);
          if (row && listed && row.configHash === serverConfigHash(def)) {
            const age = now() - Date.parse(row.listedAt as string);
            const last = failedAt.get(def.id);
            if (age > ttl && !inflight.has(def.id) && (last === undefined || now() - last >= retryAfter)) {
              // Stale rows answer this call; the next one sees the new list.
              const run = refresh(def, pool).then(() => undefined);
              background.add(run);
              void run.finally(() => background.delete(run));
            }
            if (row.lastError) errors.push({ server: def.id, error: row.lastError });
            return;
          }
          const last = failedAt.get(def.id);
          if (last !== undefined && now() - last < retryAfter) {
            const stored = row?.lastError;
            errors.push({ server: def.id, error: stored ?? 'The server failed to list its tools a moment ago.' });
            return;
          }
          const error = await refresh(def, pool);
          if (error) errors.push({ server: def.id, error });
        })
      );
      return errors;
    },
    search(serverIds, query, limit) {
      return withDb((db) => searchGatewayCatalog(db, query, { serverIds, limit }));
    },
    tool(serverId, tool, borrowed) {
      return withDb((db) => readGatewayTool(db, serverId, tool), borrowed);
    },
    servers() {
      return withDb((db) => readGatewayServers(db));
    },
    async settled() {
      await Promise.allSettled([...background, ...inflight.values()]);
    },
    close() {
      if (memory) closeDatabase(memory);
      memory = null;
    },
  };
  return catalog;
}
