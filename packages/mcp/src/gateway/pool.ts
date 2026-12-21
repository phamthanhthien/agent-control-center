import { scryptSync } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { ToolListChangedNotificationSchema } from '@modelcontextprotocol/sdk/types.js';
import { redactSecretText, redactSecretValues, secretRefNamesOf, secretStore, substituteSecretRefs, type ResolvedSecret, type SecretStore } from '@acc/core';
import { isUnauthorized, signInError, storedProviderFor } from './oauth.js';
import type { ConnectHooks, Connector, Downstream, DownstreamResult, DownstreamTool, GatewayServerDef } from './types.js';

/*
 * The warm pool of docs/design/tool-gateway.md §5.3: a downstream server is started on first use and kept for the
 * next `find_mcp` and `call_tool`, instead of starting and closing it on every call.
 *
 * - `maxLive` servers at most; the least recently used idle one is closed to make room.
 * - A server idle for `idleMs` is closed.
 * - A server that crashes leaves the pool; the next use starts it again. A call that was running when the server died
 *   reports the error and is not repeated, because the tool may already have acted.
 * - A `${secret:<name>}` reference in env or headers is replaced by the stored value here and nowhere else, when a server
 *   starts (A9). Every resolved value of 8 characters or more is replaced by `[secret:<name>]` in what the server returns.
 * - One pool per ACC MCP process. The process hooks (kill the children at exit, on a signal and when the agent closes
 *   stdin) are installed on the first start only, so a connection that never uses the gateway touches no signal.
 */

export interface PoolOptions {
  /** Live downstream servers at once. Default 4. */
  maxLive: number;
  /** Close a server after this long without a call. Default 5 minutes. */
  idleMs: number;
  /** Ids of servers `prewarm()` starts. Default none. */
  prewarm: string[];
  /** Default 60 s, as before the pool. */
  callTimeoutMs: number;
  /** Default 20 s. */
  startTimeoutMs: number;
}

export const POOL_DEFAULTS: PoolOptions = { maxLive: 4, idleMs: 5 * 60_000, prewarm: [], callTimeoutMs: 60_000, startTimeoutMs: 20_000 };

export interface PooledClient {
  readonly server: string;
  listTools(): Promise<{ tools: DownstreamTool[]; version?: string | undefined }>;
  callTool(name: string, args: Record<string, unknown>): Promise<DownstreamResult>;
}

export interface PoolStats {
  live: { server: string; startedAt: number; lastUsedAt: number; calls: number }[];
}

export interface Pool {
  /** A connected client for one server, started if needed. Concurrent callers share one start. */
  acquire(def: GatewayServerDef): Promise<PooledClient>;
  /** `tools/list`, started on demand. Repeated once when the server died while it was answering. */
  list(def: GatewayServerDef): Promise<{ tools: DownstreamTool[]; version?: string | undefined }>;
  /** One tool call, started on demand. Never repeated: see the header. */
  call(def: GatewayServerDef, tool: string, args: Record<string, unknown>): Promise<DownstreamResult>;
  /** Start the servers named in `options.prewarm`. Failures are ignored. */
  prewarm(defs: GatewayServerDef[]): Promise<void>;
  /** Close every server. Called when the MCP connection closes. */
  close(): Promise<void>;
  stats(): PoolStats;
}

export interface CreatePoolOptions extends Partial<PoolOptions> {
  /** How a server is connected. Default: the SDK client (stdio or streamable HTTP). */
  connector?: Connector;
  /** Where `${secret:<name>}` references and OAuth tokens come from. Default: the store of this machine, opened on first use. */
  secrets?: SecretStore;
  /** Called when a live server sends `notifications/tools/list_changed`. */
  onToolsChanged?: (serverId: string) => void;
  now?: () => number;
  /** Also close the children on SIGINT, SIGTERM, SIGHUP and when stdin closes (the MCP server process). Default false. */
  processHooks?: boolean;
}

// The service reconstructs definitions per request. Compare the full input before reusing a key,
// and bound retention when a process serves many workspaces.
const fingerprints = new Map<string, { config: string; hash: string }>();

/** Hash of what starts a server: command, args, url and the NAMES of its environment variables, never the values. */
export function serverConfigHash(def: GatewayServerDef): string {
  const parts: unknown[] = [def.url ?? null, def.command ?? null, def.args, Object.keys(def.env).sort()];
  const headers = Object.keys(def.headers ?? {}).sort();
  const refs = [...new Set([...secretRefNamesOf(def.env), ...secretRefNamesOf(def.headers)])].sort();
  if (headers.length > 0 || refs.length > 0) parts.push({ headers, refs });
  // URLs and arguments can contain credentials. Catalog keys must be stable across processes.
  const config = JSON.stringify(parts);
  const key = JSON.stringify([def.workspace, def.id]);
  const cached = fingerprints.get(key);
  if (cached?.config === config) return cached.hash;
  const hash = scryptSync(config, 'acc:gateway:config:v1', 32).toString('hex');
  fingerprints.delete(key);
  if (fingerprints.size >= 64) fingerprints.delete(fingerprints.keys().next().value!);
  fingerprints.set(key, { config, hash });
  return hash;
}

/** The SDK client over stdio or streamable HTTP. */
export const connectDownstream: Connector = async (def: GatewayServerDef, hooks: ConnectHooks): Promise<Downstream> => {
  const client = new Client({ name: 'agent-control-center-gateway', version: '0.0.0' });
  client.onclose = hooks.onClosed;
  client.setNotificationHandler(ToolListChangedNotificationSchema, () => {
    hooks.onToolsChanged();
  });
  let transport: StdioClientTransport | StreamableHTTPClientTransport;
  if (def.url) {
    transport = new StreamableHTTPClientTransport(new URL(def.url), {
      ...(hooks.authProvider ? { authProvider: hooks.authProvider } : {}),
      ...(def.headers && Object.keys(def.headers).length > 0 ? { requestInit: { headers: def.headers } } : {}),
    });
  } else {
    if (!def.command) throw new Error(`${def.id} has no MCP command`);
    // The SDK adds a small safe base environment to the variables of the tool.
    transport = new StdioClientTransport({ command: def.command, args: def.args, env: def.env, stderr: 'ignore' });
  }
  /** A server that answers 401 needs a sign-in the agent cannot do for ACC's client: say which command does it. */
  const signedOut = (error: unknown): unknown => (isUnauthorized(error) ? signInError(def.id) : error);
  try {
    await client.connect(transport);
  } catch (error) {
    await client.close().catch(() => undefined);
    throw signedOut(error);
  }
  return {
    async listTools(timeoutMs) {
      try {
        const tools: DownstreamTool[] = [];
        let cursor: string | undefined;
        // A server may page its list; ten pages is far beyond any real one.
        for (let page = 0; page < 10; page += 1) {
          const listed = await client.listTools(cursor ? { cursor } : undefined, { timeout: timeoutMs });
          for (const item of listed.tools)
            tools.push({
              name: item.name,
              title: item.title,
              description: item.description,
              inputSchema: item.inputSchema,
              annotations: item.annotations as Record<string, unknown> | undefined,
            });
          cursor = listed.nextCursor;
          if (!cursor) break;
        }
        return { tools, version: client.getServerVersion()?.version };
      } catch (error) {
        throw signedOut(error);
      }
    },
    async callTool(name, args, timeoutMs) {
      try {
        const result = await client.callTool({ name, arguments: args }, undefined, { timeout: timeoutMs });
        return { isError: result.isError === true, content: result.content };
      } catch (error) {
        throw signedOut(error);
      }
    },
    close: () => client.close(),
    pid: () => (transport instanceof StdioClientTransport ? transport.pid : null),
  };
};

interface Entry {
  id: string;
  hash: string;
  startedAt: number;
  lastUsedAt: number;
  calls: number;
  inflight: number;
  closed: boolean;
  /** Values resolved from ${secret:...} for this start. Never leave the pool: they only serve to redact results. */
  secrets: ResolvedSecret[];
  downstream: Downstream | null;
  timer: ReturnType<typeof setTimeout> | undefined;
  ready: Promise<void>;
}

export function createPool(options: CreatePoolOptions = {}): Pool {
  const limits: PoolOptions = { ...POOL_DEFAULTS, ...stripUndefined(options) };
  const connector = options.connector ?? connectDownstream;
  const now = options.now ?? Date.now;
  const entries = new Map<string, Entry>();
  let uninstall: (() => void) | null = null;

  const killAllSync = (): void => {
    for (const entry of entries.values()) {
      const pid = entry.downstream?.pid();
      if (!pid) continue;
      try {
        process.kill(pid);
      } catch {
        // Already gone.
      }
    }
  };

  /** First start only: see the header. */
  function installProcessHooks(): void {
    if (uninstall) return;
    const removers: (() => void)[] = [];
    process.on('exit', killAllSync);
    removers.push(() => process.off('exit', killAllSync));
    if (options.processHooks) {
      const leave = (): void => {
        killAllSync();
        process.exit(0);
      };
      for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
        process.once(signal, leave);
        removers.push(() => process.off(signal, leave));
      }
      const onStdinClose = (): void => {
        killAllSync();
        void pool.close();
      };
      process.stdin.once('close', onStdinClose);
      removers.push(() => process.stdin.off('close', onStdinClose));
    }
    uninstall = () => {
      for (const remove of removers) remove();
      uninstall = null;
    };
  }

  let store = options.secrets;
  /** The secret store is opened when a server first needs it. */
  const getStore = (): SecretStore => (store ??= secretStore());

  /** `${secret:<name>}` replaced by values, for one start. A missing secret stops the start and names the command that sets it. */
  async function resolveDef(def: GatewayServerDef): Promise<{ def: GatewayServerDef; secrets: ResolvedSecret[] }> {
    const names = [...new Set([...secretRefNamesOf(def.env), ...secretRefNamesOf(def.headers)])];
    if (names.length === 0) return { def, secrets: [] };
    const found = new Map<string, string>();
    for (const name of names) {
      const value = await getStore().get(name);
      if (value !== null) found.set(name, value);
    }
    const missing = names.filter((name) => !found.has(name));
    if (missing.length > 0)
      throw new Error(
        `${def.id} needs ${missing.map((name) => `the secret ${name}`).join(' and ')}. Run: ${missing.map((name) => `acc secret set ${name}`).join(' and ')}`
      );
    const lookup = (name: string): string | null => found.get(name) ?? null;
    return {
      def: {
        ...def,
        env: substituteSecretRefs(def.env, lookup).values,
        headers: def.headers ? substituteSecretRefs(def.headers, lookup).values : undefined,
      },
      secrets: names.map((name) => ({ name, value: found.get(name) ?? '' })),
    };
  }

  function forget(entry: Entry): void {
    entry.closed = true;
    clearTimeout(entry.timer);
    entry.timer = undefined;
    if (entries.get(entry.id) === entry) entries.delete(entry.id);
    if (entries.size === 0) uninstall?.();
  }

  async function shutdown(entry: Entry): Promise<void> {
    forget(entry);
    await entry.ready.catch(() => undefined);
    await entry.downstream?.close().catch(() => undefined);
  }

  function armIdle(entry: Entry): void {
    clearTimeout(entry.timer);
    entry.timer = undefined;
    if (entry.closed || entry.inflight > 0) return;
    entry.timer = setTimeout(() => void shutdown(entry), limits.idleMs);
    entry.timer.unref?.();
  }

  function begin(def: GatewayServerDef, hash: string): Entry {
    const started = now();
    const entry: Entry = {
      id: def.id,
      hash,
      startedAt: started,
      lastUsedAt: started,
      calls: 0,
      inflight: 0,
      closed: false,
      secrets: [],
      downstream: null,
      timer: undefined,
      ready: Promise.resolve(),
    };
    entries.set(def.id, entry);
    entry.ready = (async () => {
      let attempt: Promise<Downstream>;
      try {
        const resolved = await resolveDef(def);
        entry.secrets = resolved.secrets;
        const authProvider = resolved.def.url ? await storedProviderFor(resolved.def, getStore()) : undefined;
        attempt = connector(resolved.def, {
          authProvider,
          onClosed: () => forget(entry),
          onToolsChanged: () => options.onToolsChanged?.(def.id),
        });
      } catch (error) {
        forget(entry);
        throw scrub(error, entry.secrets);
      }
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`${def.id} did not start within ${limits.startTimeoutMs} ms`)), limits.startTimeoutMs);
      });
      try {
        entry.downstream = await Promise.race([attempt, timeout]);
      } catch (error) {
        forget(entry);
        // A server that connects after the timeout must not be left running.
        void attempt.then((late) => late.close()).catch(() => undefined);
        throw scrub(error, entry.secrets);
      } finally {
        clearTimeout(timer);
      }
      if (entry.closed) {
        // Closed (or crashed) while starting.
        void entry.downstream.close().catch(() => undefined);
        throw new Error(`${def.id} closed while starting`);
      }
      installProcessHooks();
      armIdle(entry);
    })();
    // The caller awaits `ready`; this keeps an unobserved failure from becoming an unhandled rejection.
    entry.ready.catch(() => undefined);
    return entry;
  }

  /** Make room for one more server: close the least recently used idle one. When every server is busy, the pool grows for now. */
  async function makeRoom(): Promise<void> {
    while ([...entries.values()].filter((entry) => !entry.closed).length >= limits.maxLive) {
      const idle = [...entries.values()].filter((entry) => !entry.closed && entry.downstream && entry.inflight === 0);
      const oldest = idle.sort((a, b) => a.lastUsedAt - b.lastUsedAt)[0];
      if (!oldest) return;
      await shutdown(oldest);
    }
  }

  async function entryOf(def: GatewayServerDef): Promise<Entry> {
    const hash = serverConfigHash(def);
    let entry = entries.get(def.id);
    if (entry && entry.hash !== hash) {
      // The config changed (a new command, args, url or variable names): the running process is the old one.
      await shutdown(entry);
      entry = undefined;
    }
    if (!entry || entry.closed) {
      await makeRoom();
      // Another caller may have started it while this one waited for room.
      entry = entries.get(def.id);
      if (!entry || entry.closed) entry = begin(def, hash);
    }
    await entry.ready;
    return entry;
  }

  async function use<T>(entry: Entry, counted: boolean, run: (downstream: Downstream) => Promise<T>): Promise<T> {
    const downstream = entry.downstream;
    if (!downstream || entry.closed) throw new Error(`${entry.id} is not running`);
    entry.inflight += 1;
    clearTimeout(entry.timer);
    entry.timer = undefined;
    entry.lastUsedAt = now();
    try {
      return await run(downstream);
    } catch (error) {
      throw scrub(error, entry.secrets);
    } finally {
      entry.inflight -= 1;
      entry.lastUsedAt = now();
      if (counted) entry.calls += 1;
      armIdle(entry);
    }
  }

  const clientOf = (entry: Entry): PooledClient => ({
    server: entry.id,
    listTools: () => use(entry, false, async (downstream) => redactSecretValues(await downstream.listTools(limits.callTimeoutMs), entry.secrets)),
    callTool: (name, args) =>
      use(entry, true, async (downstream) => redactSecretValues(await downstream.callTool(name, args, limits.callTimeoutMs), entry.secrets)),
  });

  const pool: Pool = {
    async acquire(def) {
      return clientOf(await entryOf(def));
    },
    async list(def) {
      const entry = await entryOf(def);
      try {
        return await clientOf(entry).listTools();
      } catch (error) {
        // The server died while answering: listing changes nothing, so one more start is safe.
        if (!entry.closed) throw error;
        return await clientOf(await entryOf(def)).listTools();
      }
    },
    async call(def, tool, args) {
      return clientOf(await entryOf(def)).callTool(tool, args);
    },
    async prewarm(defs) {
      await Promise.allSettled(defs.filter((def) => limits.prewarm.includes(def.id)).map((def) => entryOf(def)));
    },
    async close() {
      await Promise.all([...entries.values()].map((entry) => shutdown(entry)));
    },
    stats() {
      return {
        live: [...entries.values()]
          .filter((entry) => !entry.closed && entry.downstream)
          .map((entry) => ({ server: entry.id, startedAt: entry.startedAt, lastUsedAt: entry.lastUsedAt, calls: entry.calls })),
      };
    },
  };
  return pool;
}

/** An error whose message holds no secret value of this server (a server may echo what it was started with). */
function scrub(error: unknown, secrets: readonly ResolvedSecret[]): unknown {
  if (!(error instanceof Error) || secrets.length === 0) return error;
  const message = redactSecretText(error.message, secrets);
  return message === error.message ? error : new Error(message);
}

function stripUndefined(options: CreatePoolOptions): Partial<PoolOptions> {
  const result: Partial<PoolOptions> = {};
  for (const key of ['maxLive', 'idleMs', 'prewarm', 'callTimeoutMs', 'startTimeoutMs'] as const) {
    const value = options[key];
    if (value !== undefined) (result as Record<string, unknown>)[key] = value;
  }
  return result;
}
