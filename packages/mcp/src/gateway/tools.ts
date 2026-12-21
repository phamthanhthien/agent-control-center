import { gatewayDatabase } from './database.js';
import { workspaceDelivery } from './delivery.js';
import { connectionPolicy, type ApprovalOptions } from './approval.js';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { homedir } from 'node:os';
import {
  resolveDelivery,
  loadMcpServers,
  loadTools,
  machineGatewaySettings,
  toolEnabled,
  toolMcpArgs,
  toolMcpCommand,
  type McpServer,
  type ToolDef,
} from '@acc/core';
import { capBytes, gatewayState, closeDatabase, openDatabase, readWorkspaceTools, type GatewayToolRow } from '@acc/db';
import { mcpDb } from '../db-ops.js';
import type { GatewayService } from '@acc/server';
import { callServer, mcpModeOf } from '../via-server.js';
import { FIND_DEFAULT_LIMIT, FIND_MAX_LIMIT, FIND_MAX_QUERIES, limitOf, queriesOf } from '../find-args.js';
import { createCatalog, type Catalog } from './catalog.js';
import { serverConfigHash, createPool, type CreatePoolOptions, type Pool } from './pool.js';
import type { FindResult, GatewayServerDef, McpHit } from './types.js';

/*
 * The gateway tools (docs/design/tool-gateway.md §3.3, §5): `find_mcp` and `call_tool`, with the old `acc_search_tool`
 * and `acc_call_tool` answering through the same catalog and pool in their old shapes.
 *
 * `gateway.ts` used to start every gateway server on each search and each call and close it again. Now a search reads
 * the catalog (catalog.ts), a call goes to a server the pool (pool.ts) keeps warm, and a result is cut to a size cap.
 */

const accHome = (): string => process.env.ACC_HOME ?? path.join(homedir(), '.acc');

/** Largest tool result `call_tool` returns, in bytes. `gateway.maxResultBytes` of machine.yaml changes it. */
export const DEFAULT_MAX_RESULT_BYTES = 24 * 1024;
export { FIND_DEFAULT_LIMIT, FIND_MAX_LIMIT, FIND_MAX_QUERIES };
const DESCRIPTION_MAX = 200;

/* ---------------------------------------------------------------------------------------------------- which servers */

/** The gateway tools declared in the registry. They are all on or off per workspace by the stored switches. */
function declaredGatewayTools(root: string, workspaceId: string | undefined): ToolDef[] {
  if (!workspaceId) return [];
  const delivery = workspaceDelivery(workspaceId);
  return loadTools(root).filter((def) => def.mcp && delivery({ kind: 'mcp', source: 'tool', id: def.id, registryGateway: def.mcp.gateway }) === 'gateway');
}

/** Gateway tools that are on for a workspace. Without a workspace the gateway is empty. */
export function gatewayTools(root: string, workspaceId: string | undefined): ToolDef[] {
  const defs = declaredGatewayTools(root, workspaceId);
  if (defs.length === 0 || !workspaceId) return [];
  const file = path.join(accHome(), 'acc.db');
  let stored: Record<string, boolean> = {};
  if (existsSync(file)) {
    const db = openDatabase(file);
    try {
      stored = readWorkspaceTools(db, workspaceId);
    } finally {
      closeDatabase(db);
    }
  }
  return defs.filter((def) => toolEnabled(def, stored));
}

/** Same as gatewayTools, with the stored switches read through the local server (ACC_MCP_MODE=server) and directly otherwise. */
export async function gatewayToolsVia(root: string, workspaceId: string | undefined): Promise<ToolDef[]> {
  const defs = declaredGatewayTools(root, workspaceId);
  if (defs.length === 0 || !workspaceId) return [];
  if (mcpModeOf() !== 'server') return gatewayTools(root, workspaceId);
  const stored = await mcpDb(accHome(), 'workspaceTools', { workspaceId });
  return defs.filter((def) => toolEnabled(def, stored));
}

/** How the pool starts a registry tool's server. The privacy variables of the tool go to its process. */
export function serverDefOf(def: ToolDef, home: string = accHome()): GatewayServerDef {
  return {
    id: def.id,
    source: 'tool',
    url: def.mcp?.url,
    command: def.mcp?.url ? undefined : toolMcpCommand(def, home),
    args: def.mcp?.url ? [] : toolMcpArgs(def),
    env: { ...def.privacy.env },
  };
}

/**
 * How the pool starts a server installed into `<ACC_HOME>/library/mcp/servers.yaml` with `gateway: true`. Its `env` and
 * `headers` keep their `${secret:<name>}` references: only the pool swaps them for values.
 */
export function libraryServerDef(server: McpServer): GatewayServerDef {
  return {
    id: server.id,
    source: 'library',
    url: server.url,
    command: server.url ? undefined : server.command,
    args: server.url ? [] : [...(server.args ?? [])],
    env: { ...server.env },
    headers: server.headers ? { ...server.headers } : undefined,
  };
}

/** The servers `find_mcp` and `call_tool` reach for a workspace: the enabled registry tools, then the library servers marked `gateway: true`. */
export async function gatewayServerDefs(root: string, workspaceId: string | undefined): Promise<GatewayServerDef[]> {
  if (!workspaceId) return [];
  return combinedDefs(root, workspaceId, await gatewayToolsVia(root, workspaceId), workspaceDelivery(workspaceId));
}

function combinedDefs(root: string, workspaceId: string, tools: ToolDef[], delivery: ReturnType<typeof workspaceDelivery>): GatewayServerDef[] {
  const defs = tools.map((def) => serverDefOf(def));
  const taken = new Set(defs.map((def) => def.id));
  const library = loadMcpServers(root).filter(
    (server) =>
      delivery({ kind: 'mcp', source: 'library', id: server.id, registryGateway: !!server.gateway }) === 'gateway' &&
      (server.command || server.url) &&
      !taken.has(server.id)
  );
  return [...defs, ...library.map(libraryServerDef)].map((def) => ({ ...def, workspace: workspaceId }));
}

/* ------------------------------------------------------------------------------------------------------ the answers */

export interface FindMcpArgs {
  query?: string | undefined;
  queries?: string[] | undefined;
  limit?: number | undefined;
  /** Search one server only; with an empty query, list its tools. */
  server?: string | undefined;
}

export interface FoundTool {
  server: string;
  tool: string;
  description: string;
  inputSchema: unknown;
}

export interface LegacySearch {
  results: FoundTool[];
  servers: string[];
  errors: { server: string; error: string }[];
}

function trimmed(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > DESCRIPTION_MAX ? `${flat.slice(0, DESCRIPTION_MAX - 1).trimEnd()}…` : flat;
}

function hitOf(row: GatewayToolRow, defs: Map<string, GatewayServerDef>, decision: Pick<McpHit, 'access' | 'approval'>): McpHit {
  const def = defs.get(row.serverId);
  return {
    id: `${row.serverId}/${row.tool}`,
    kind: 'mcp',
    title: row.title || row.tool,
    description: trimmed(row.description),
    snippet: row.snippet,
    delivery: 'gateway',
    source: `${def?.source ?? 'tool'}:${row.serverId}`,
    server: row.serverId,
    tool: row.tool,
    inputSchema: row.inputSchema,
    access: decision.access,
    approval: decision.approval,
  };
}

export interface CappedContent {
  content: unknown;
  truncated: boolean;
  originalBytes: number;
}

const bytesOf = (text: string): number => Buffer.byteLength(text, 'utf8');

/**
 * Cut a tool result to `maxBytes` (§5.4). Text is cut at a character boundary. An image or an embedded resource passes
 * unchanged while it fits in what is left of the cap, and is replaced by a one-line note when it does not.
 */
export function capContent(content: unknown, maxBytes: number): CappedContent {
  const serialized = JSON.stringify(content ?? null);
  const originalBytes = bytesOf(serialized);
  if (originalBytes <= maxBytes) return { content, truncated: false, originalBytes };
  const items: unknown[] = Array.isArray(content) ? content : [{ type: 'text', text: typeof content === 'string' ? content : serialized }];
  const kept: unknown[] = [];
  let left = maxBytes;
  let omitted = 0;
  for (const item of items) {
    const part = item as { type?: unknown; text?: unknown };
    if (left <= 0) {
      omitted += 1;
      continue;
    }
    if (part && typeof part === 'object' && part.type === 'text' && typeof part.text === 'string') {
      const text = capBytes(part.text, left);
      left -= bytesOf(text);
      kept.push({ ...(item as object), text });
      continue;
    }
    const size = bytesOf(JSON.stringify(item ?? null));
    if (size <= left) {
      kept.push(item);
      left -= size;
    } else {
      const kind = part && typeof part === 'object' && typeof part.type === 'string' ? part.type : 'item';
      kept.push({ type: 'text', text: `[${kind} omitted: ${size} bytes does not fit in the ${maxBytes} byte limit]` });
    }
  }
  if (omitted > 0) kept.push({ type: 'text', text: `[${omitted} more item${omitted === 1 ? '' : 's'} omitted at the ${maxBytes} byte limit]` });
  return { content: kept, truncated: true, originalBytes };
}

export interface GatewayOptions extends ApprovalOptions {
  /** `<ACC_HOME>/acc.db`, for the catalog. Default: the one of this machine. */
  file?: string;
  pool?: Pool;
  catalog?: Catalog;
  poolOptions?: CreatePoolOptions;
  maxResultBytes?: number;
  /** Close the downstream servers on a signal and when stdin closes: for the ACC MCP server process. */
  processHooks?: boolean;
}

export interface Gateway {
  readonly pool: Pool;
  readonly catalog: Catalog;
  findMcp(defs: GatewayServerDef[], args: FindMcpArgs, workspace?: string | undefined): Promise<FindResult<McpHit>>;
  callTool(defs: GatewayServerDef[], server: string, tool: string, args: Record<string, unknown> | undefined, workspace?: string | undefined): Promise<unknown>;
  /** `acc_search_tool`: the old result shape. */
  searchLegacy(defs: GatewayServerDef[], query: string): Promise<LegacySearch>;
  /** `acc_call_tool`: the old result shape. */
  callLegacy(
    defs: GatewayServerDef[],
    server: string,
    tool: string,
    args: Record<string, unknown> | undefined,
    workspace?: string | undefined
  ): Promise<unknown>;
  /** List servers again now (all of `defs`, or the one named). Returns the error per server that failed. */
  refresh(defs: GatewayServerDef[], server?: string): Promise<{ server: string; error: string }[]>;
  close(): Promise<void>;
}

export function createGateway(options: GatewayOptions = {}): Gateway {
  const known = new Map<string, GatewayServerDef>();
  const remember = (defs: GatewayServerDef[]): void => {
    for (const def of defs) known.set(def.id, def);
  };
  const catalogRef: { current: Catalog | null } = { current: null };
  const catalog = options.catalog ?? createCatalog({ file: options.file ?? path.join(accHome(), 'acc.db') });
  catalogRef.current = catalog;
  const direct =
    options.pool ??
    createPool({
      ...options.poolOptions,
      processHooks: options.processHooks ?? false,
      // The server says its list changed: list it again, behind the answer to the current call.
      onToolsChanged: (serverId) => {
        const def = known.get(serverId);
        if (def) void catalog.refresh(def, pool).catch(() => undefined);
      },
    });
  const pool = mcpModeOf() === 'server' && !options.pool ? viaPool(direct) : direct;
  const maxBytes = options.maxResultBytes ?? machineGatewaySettings().maxResultBytes ?? DEFAULT_MAX_RESULT_BYTES;

  const idsOf = (defs: GatewayServerDef[]): string[] => defs.map((def) => def.id);

  async function call(defs: GatewayServerDef[], server: string, tool: string, args: Record<string, unknown> | undefined): Promise<unknown> {
    const def = defs.find((item) => item.id === server);
    if (!def) return undefined;
    remember(defs);
    try {
      const result = await pool.call(def, tool, args ?? {});
      const capped = capContent(result.content, maxBytes);
      return {
        server,
        tool,
        isError: result.isError,
        content: capped.content,
        ...(capped.truncated ? { truncated: true, originalBytes: capped.originalBytes } : {}),
      };
    } catch (error) {
      return { server, tool, error: error instanceof Error ? error.message : String(error) };
    }
  }

  const policy = connectionPolicy(options.file ?? path.join(accHome(), 'acc.db'), options);
  function checked(defs: GatewayServerDef[], server: string, tool: string, args: Record<string, unknown> | undefined, workspace?: string) {
    return policy.run(
      workspace,
      server,
      tool,
      args ?? {},
      idsOf(defs),
      async (db) => {
        // An injected catalog may use a different database.
        const borrowed = options.catalog || options.file === ':memory:' ? undefined : db;
        remember(defs);
        const errors = await catalog.ensure(
          defs.filter((def) => def.id === server),
          pool,
          borrowed
        );
        return errors.length ? null : (catalog.tool(server, tool, borrowed)?.annotations ?? null);
      },
      () => call(defs, server, tool, args)
    );
  }
  return {
    pool,
    catalog,
    async findMcp(defs, args, workspace) {
      remember(defs);
      const limit = limitOf(args.limit);
      if (args.server !== undefined && !defs.some((def) => def.id === args.server))
        return { hits: [], hint: `Unknown or disabled gateway server: ${args.server}. Servers: ${idsOf(defs).join(', ') || 'none'}.` };
      const active = args.server === undefined ? defs : defs.filter((def) => def.id === args.server);
      if (active.length === 0) return { hits: [], hint: 'No MCP server is served through ACC for this repo.' };
      const errors = await catalog.ensure(active, pool);
      const byId = new Map(active.map((def) => [def.id, def]));
      const rules = policy.load();
      const hits: McpHit[] = [];
      const seen = new Set<string>();
      for (const query of queriesOf(args))
        for (const row of catalog.search(idsOf(active), query, limit)) {
          const id = `${row.serverId}/${row.tool}`;
          if (seen.has(id)) continue;
          seen.add(id);
          hits.push(hitOf(row, byId, policy.decide(rules, workspace, row.serverId, row.tool, row.annotations)));
        }
      const result: FindResult<McpHit> = { hits: hits.slice(0, limit) };
      if (result.hits.length === 0) result.hint = 'Nothing matched. Try other words, or pass server with an empty query to list the tools of one server.';
      if (errors.length > 0) result.errors = errors.map((item) => ({ source: `tool:${item.server}`, error: item.error }));
      return result;
    },
    callTool: checked,
    async searchLegacy(defs, query) {
      remember(defs);
      const errors = defs.length > 0 ? await catalog.ensure(defs, pool) : [];
      const rows = defs.length > 0 ? catalog.search(idsOf(defs), query, FIND_MAX_LIMIT) : [];
      return {
        results: rows.map((row) => ({ server: row.serverId, tool: row.tool, description: row.description, inputSchema: row.inputSchema })),
        servers: idsOf(defs),
        errors,
      };
    },
    async callLegacy(defs, server, tool, args, workspace) {
      const result = await checked(defs, server, tool, args, workspace);
      return idsOf(defs).includes(server) ? result : { error: `Unknown or disabled gateway server: ${server}`, servers: idsOf(defs) };
    },
    async refresh(defs, server) {
      remember(defs);
      const targets = server === undefined ? defs : defs.filter((def) => def.id === server);
      const failed: { server: string; error: string }[] = [];
      await Promise.all(
        targets.map(async (def) => {
          const error = await catalog.refresh(def, pool);
          if (error) failed.push({ server: def.id, error });
        })
      );
      return failed;
    },
    async close() {
      await catalog.settled();
      await pool.close();
      catalog.close();
    },
  };
}

/* -------------------------------------------------------------------------------- the old entry points (gateway.ts) */

let shared: { file: string; gateway: Gateway } | null = null;

/** The gateway of this process for callers that pass no instance. It is rebuilt when ACC_HOME points somewhere else. */
export function sharedGateway(): Gateway {
  const file = path.join(accHome(), 'acc.db');
  if (shared && shared.file === file) return shared.gateway;
  const old = shared?.gateway;
  shared = { file, gateway: createGateway({ file }) };
  if (old) void old.close();
  return shared.gateway;
}

/** Close the shared gateway and its servers. */
export async function closeSharedGateway(): Promise<void> {
  const current = shared;
  shared = null;
  await current?.gateway.close();
}

/** Tools of the enabled gateway servers whose words match `query`. An empty query lists them all (capped). */
export function searchGatewayTools(defs: ToolDef[], query: string): Promise<LegacySearch> {
  return sharedGateway().searchLegacy(
    defs.map((def) => serverDefOf(def)),
    query
  );
}

/** Call one tool of an enabled gateway server. A server that is not in `defs` is refused: the gateway is not a way around the tool switches. */
export function callGatewayTool(defs: ToolDef[], server: string, tool: string, args: Record<string, unknown> | undefined): Promise<unknown> {
  return sharedGateway().callLegacy(
    defs.map((def) => serverDefOf(def)),
    server,
    tool,
    args
  );
}
/** The server resolves its own definitions. No command, environment or secret is accepted over HTTP. */
export function createGatewayService(root: string): GatewayService {
  const catalog = createCatalog({ file: path.join(accHome(), 'acc.db') });
  const open = gatewayDatabase(path.join(accHome(), 'acc.db'));
  const known = new Map<string, GatewayServerDef>();
  const pool = createPool({
    onToolsChanged(id) {
      const def = known.get(id);
      if (def) void catalog.refresh(def, pool).catch(() => undefined);
    },
  });
  return {
    async run(workspace, server, hash, call) {
      const db = open();
      let defs: GatewayServerDef[];
      try {
        const state = gatewayState(db, workspace);
        const stored = readWorkspaceTools(db, workspace);
        const delivery: ReturnType<typeof workspaceDelivery> = (input) => resolveDelivery(input, state.mode, state.choices[input.kind + ':' + input.id]);
        const tools = loadTools(root).filter(
          (def) => def.mcp && toolEnabled(def, stored) && delivery({ kind: 'mcp', source: 'tool', id: def.id, registryGateway: def.mcp.gateway }) === 'gateway'
        );
        defs = combinedDefs(root, workspace, tools, delivery);
      } finally {
        closeDatabase(db);
      }
      const def = defs.find((item) => item.id === server);
      if (!def || serverConfigHash(def) !== hash) return null;
      known.set(server, def);
      try {
        return { result: call ? await pool.call(def, call.tool, call.args) : await pool.list(def) };
      } catch (error) {
        return { error: error instanceof Error ? error.message : 'Downstream failed' };
      }
    },
    async close() {
      await pool.close();
      await catalog.settled();
      catalog.close();
    },
  };
}

function viaPool(local: Pool): Pool {
  async function request<T>(def: GatewayServerDef, fallback: () => Promise<T>, call?: { tool: string; args: Record<string, unknown> }): Promise<T> {
    if (!def.workspace) return fallback();
    const answer = await callServer<{ result: T } | { error: string }>(call ? '/api/v1/gateway/call' : '/api/v1/gateway/list', {
      method: 'POST',
      body: { workspace: def.workspace, server: def.id, hash: serverConfigHash(def), ...call },
      timeoutMs: 90_000,
      once: !!call,
    });
    if (!answer) return fallback();
    if ('error' in answer) throw new Error(answer.error);
    return answer.result;
  }
  return {
    ...local,
    list: (def) => request(def, () => local.list(def)),
    call: (def, tool, args) => request(def, () => local.call(def, tool, args), { tool, args }),
  };
}
