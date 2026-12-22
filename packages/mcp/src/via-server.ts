import { spawnDetachedServer, tryConnectServer } from '@acc/server-client';
import { findRepos } from './repoCatalog.js';
import { memoryForgetTool, memorySaveTool, memorySearchTool, type MemorySaveArgs, type MemorySearchArgs } from './memory.js';
import { accHomeDir, resumeContextTool, saveHandoffTool, type SaveHandoffArgs, type Scope } from './tools.js';
import { callRow, recordCall, telemetryOn, type CallRecord, type CallRow } from './telemetry.js';

/*
 * The hot MCP calls (resume_context, save_handoff, find_repo) through the local server.
 * `ACC_MCP_MODE=server` asks the server of this ACC home, starting it on demand; any failure falls back to
 * the direct implementation in this process. Nothing here writes to stdout: MCP uses it for protocol frames.
 */

export type McpMode = 'direct' | 'server';

/** `direct` (default): this process opens the database itself. `server`: ask the local server first. */
export function mcpModeOf(env: Record<string, string | undefined> = process.env): McpMode {
  return env.ACC_MCP_MODE === 'server' ? 'server' : 'direct';
}

/** Time to wait for an on-demand server start before answering directly. */
const START_TIMEOUT_MS = 5000;
/** Time limit of one call to a running server. */
const CALL_TIMEOUT_MS = 20_000;

let accBin: string | undefined;

/** The CLI tells the MCP server which `acc` binary starts the local server on demand. Without it no server is started. */
export function configureMcpServer(options: { accBin: string }): void {
  accBin = options.accBin;
}

export interface ViaServerOptions {
  home?: string;
  /** Test seam: override the starter (default spawns `acc server run` detached when `configureMcpServer` was called). */
  start?: () => void | Promise<void>;
  startTimeoutMs?: number;
  /** Direct implementation used when the server does not answer. */
  mode?: McpMode;
}

/** One JSON request to the local server. Resolves null when there is no usable answer, so the caller goes direct. */
export async function callServer<T>(
  route: string,
  init: { method: 'GET' | 'POST'; body?: unknown; timeoutMs?: number; once?: boolean },
  options: ViaServerOptions = {}
): Promise<T | null> {
  if ((options.mode ?? mcpModeOf()) !== 'server') return null;
  const home = options.home ?? accHomeDir();
  let dispatched = false;
  const start = options.start ?? (accBin ? spawnDetachedServer({ home, accBin }) : undefined);
  try {
    const connection = await tryConnectServer({ home, start, startTimeoutMs: options.startTimeoutMs ?? START_TIMEOUT_MS });
    if (!connection) return null;
    dispatched = true;
    const response = await fetch(`http://127.0.0.1:${connection.info.port}${route}`, {
      method: init.method,
      headers: {
        authorization: `Bearer ${connection.info.token}`,
        'x-acc-request': '1',
        ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: AbortSignal.timeout(init.timeoutMs ?? CALL_TIMEOUT_MS),
    });
    if (!response.ok) {
      if (init.once && ![400, 401, 403, 404, 503].includes(response.status)) throw new Error('Gateway request failed');
      return null;
    }
    return (await response.json()) as T;
  } catch (error) {
    // A lost response after dispatch must never cause a second write.
    if (init.once && dispatched && (error as { cause?: { code?: string } })?.cause?.code !== 'ECONNREFUSED') throw new Error('Gateway call outcome unknown');
    return null;
  }
}

/** `resume_context` through the server, else directly. */
export async function resumeContextVia(cwd: string, scope: Scope, args: { branch?: string; spec?: string }, client?: string, options?: ViaServerOptions) {
  const served = await callServer<Awaited<ReturnType<typeof resumeContextTool>>>(
    '/api/v1/mcp/resume-context',
    { method: 'POST', body: { cwd, scope, branch: args.branch, spec: args.spec, client } },
    options
  );
  return served ?? resumeContextTool(cwd, scope, args, client);
}

/** `save_handoff` through the server, else directly. */
export async function saveHandoffVia(cwd: string, scope: Scope, args: SaveHandoffArgs, client?: string, options?: ViaServerOptions) {
  const served = await callServer<Awaited<ReturnType<typeof saveHandoffTool>>>(
    '/api/v1/mcp/save-handoff',
    { method: 'POST', body: { cwd, scope, args, client } },
    options
  );
  return served ?? saveHandoffTool(cwd, scope, args, client);
}

/** `find_repo` through the server, else directly. */
export async function findReposVia(query?: string, options?: ViaServerOptions) {
  const route = `/api/v1/mcp/repos${query ? `?query=${encodeURIComponent(query)}` : ''}`;
  const served = await callServer<ReturnType<typeof findRepos>>(route, { method: 'GET' }, options);
  return served ?? findRepos(query);
}

/** `memory_search` through the server, else directly. */
export async function memorySearchVia(scope: Scope, args: MemorySearchArgs, client?: string, options?: ViaServerOptions) {
  const served = await callServer<Awaited<ReturnType<typeof memorySearchTool>>>(
    '/api/v1/mcp/memory/search',
    { method: 'POST', body: { scope, args, client } },
    options
  );
  return served ?? memorySearchTool(scope, args, client);
}

/** `memory_save` through the server, else directly. The ids this connection saved stay in `created` either way. */
export async function memorySaveVia(scope: Scope, args: MemorySaveArgs, created: Set<string>, client?: string, options?: ViaServerOptions) {
  const served = await callServer<Awaited<ReturnType<typeof memorySaveTool>>>(
    '/api/v1/mcp/memory/save',
    { method: 'POST', body: { scope, args, client } },
    options
  );
  if (!served) return memorySaveTool(scope, args, created, client);
  if ('id' in served && served.saved && typeof served.id === 'string') created.add(served.id);
  return served;
}

/** `memory_forget` through the server, else directly. The server learns which ids this connection saved from `created`. */
export async function memoryForgetVia(scope: Scope, args: { id?: string }, created: Set<string>, options?: ViaServerOptions) {
  const served = await callServer<ReturnType<typeof memoryForgetTool>>(
    '/api/v1/mcp/memory/forget',
    { method: 'POST', body: { scope, args, created: [...created] } },
    options
  );
  return served ?? memoryForgetTool(scope, args, created);
}

/**
 * One mcp_calls row through the server, else written directly. Nothing is sent while the telemetry switch is off, so the
 * server is not started for it. Never throws and the caller does not have to wait for it.
 */
export async function recordCallVia(call: CallRecord, options?: ViaServerOptions): Promise<void> {
  try {
    if (!telemetryOn()) return;
    const row: CallRow = callRow(call);
    const served = await callServer<{ recorded: boolean }>('/api/v1/mcp/telemetry', { method: 'POST', body: row }, options);
    if (!served) recordCall(call);
  } catch {
    // Telemetry is best effort.
  }
}
