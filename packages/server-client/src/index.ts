import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createLocalServerClient } from '@acc/server/client';
import { homeIdFor } from '@acc/server/container';
import { defaultLockProbe, readDiscovery, type DiscoveryInfo, type LockProbe } from '@acc/server/discovery';

/** API version this client speaks. The server reports its own in /api/v1/health. */
export const CLIENT_API_VERSION = '1';

export type ServerClientErrorCode =
  /** No live server and no way (or permission) to start one. */
  | 'not-running'
  /** The starter threw or the spawned process exited before the server came up. */
  | 'start-failed'
  /** The server did not answer within the start timeout. */
  | 'start-timeout'
  /** The server answered but its API version, home or app version does not match. */
  | 'incompatible'
  /** The server rejected the token in server.json. */
  | 'unauthorized'
  /** The server answered with something that is not a health response. */
  | 'invalid-response';

/** Every failure of this library is one of these, so callers can pick a fallback by `code`. */
export class ServerClientError extends Error {
  constructor(
    readonly code: ServerClientErrorCode,
    message: string,
    options?: { cause?: unknown }
  ) {
    super(message, options);
    this.name = 'ServerClientError';
  }
}

export interface ServerHealth {
  status: 'ok';
  apiVersion: string;
  schemaVersion: string;
  appVersion: string;
  instanceId: string;
  homeId: string;
}

export type LocalServerClient = ReturnType<typeof createLocalServerClient>;

export interface ServerConnection {
  client: LocalServerClient;
  info: DiscoveryInfo;
  health: ServerHealth;
  /** True when this call started the server. */
  started: boolean;
}

export interface ConnectOptions {
  home: string;
  /** API version to require. Default: CLIENT_API_VERSION. */
  apiVersion?: string;
  /** When set, the server's appVersion must equal it (an old server after `npm i -g`). */
  appVersion?: string;
  /**
   * Start a server for this home when none answers. It must not write to stdout (MCP uses stdout for
   * protocol frames). Without it, a missing server raises 'not-running'. See `spawnDetachedServer`.
   */
  start?: () => void | Promise<void>;
  /** Total time to wait for a started server to answer, in ms. Default 15 s. */
  startTimeoutMs?: number;
  /** Time limit of one health probe, in ms. Default 2 s. */
  probeTimeoutMs?: number;
  /** Delay between readiness polls, in ms. Default 100. */
  pollMs?: number;
  probe?: LockProbe;
}

type Probe = { kind: 'down' } | { kind: 'unauthorized' } | { kind: 'ok'; info: DiscoveryInfo; health: ServerHealth };

function isHealth(value: unknown): value is ServerHealth {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return v.status === 'ok' && ['apiVersion', 'schemaVersion', 'appVersion', 'instanceId', 'homeId'].every((key) => typeof v[key] === 'string' && v[key] !== '');
}

/** Read server.json and ask /health once. Never throws: any failure to reach the server is "down". */
async function probeOnce(options: ConnectOptions): Promise<Probe> {
  const info = readDiscovery(options.home);
  if (!info || !(options.probe ?? defaultLockProbe).isAlive(info.pid)) return { kind: 'down' };
  try {
    const client = createLocalServerClient(`http://127.0.0.1:${info.port}`, info.token);
    const response = await client.api.v1.health.$get(undefined, { init: { signal: AbortSignal.timeout(options.probeTimeoutMs ?? 2000) } });
    if (response.status === 401 || response.status === 403) return { kind: 'unauthorized' };
    if (!response.ok) return { kind: 'down' };
    const health: unknown = await response.json();
    if (!isHealth(health)) throw new ServerClientError('invalid-response', 'Local server returned an unexpected health response; restart the server');
    return { kind: 'ok', info, health };
  } catch (error) {
    if (error instanceof ServerClientError) throw error;
    return { kind: 'down' };
  }
}

/** The version handshake: same API version, same home, and the app version when the caller pins one. */
export function checkHandshake(health: ServerHealth, options: Pick<ConnectOptions, 'home' | 'apiVersion' | 'appVersion'>): void {
  const wanted = options.apiVersion ?? CLIENT_API_VERSION;
  if (health.apiVersion !== wanted) {
    throw new ServerClientError(
      'incompatible',
      `Local server speaks API ${health.apiVersion}, this client needs ${wanted}; restart the server with acc server stop`
    );
  }
  if (health.homeId !== homeIdFor(options.home)) {
    throw new ServerClientError('incompatible', 'Local server belongs to another ACC home; restart it for this home');
  }
  if (options.appVersion !== undefined && health.appVersion !== options.appVersion) {
    throw new ServerClientError(
      'incompatible',
      `Local server is version ${health.appVersion}, this install is ${options.appVersion}; restart the server with acc server stop`
    );
  }
}

function accept(found: Extract<Probe, { kind: 'ok' }>, options: ConnectOptions, started: boolean): ServerConnection {
  checkHandshake(found.health, options);
  return { client: reconnectingClient(found.info, options), info: found.info, health: found.health, started };
}

/**
 * A client that follows the server across a restart: when a GET cannot reach the server, it reads server.json again,
 * checks the new server the same way, and sends the request once more with the new port and token. Writes are never
 * sent twice, because the first attempt may have reached the server before the connection dropped.
 */
function reconnectingClient(first: DiscoveryInfo, options: ConnectOptions): LocalServerClient {
  let current = first;
  let pending: Promise<DiscoveryInfo> | undefined;
  const rediscover = () =>
    (pending ??= (async () => {
      const state = await probeOnce(options);
      if (state.kind !== 'ok') throw new ServerClientError('not-running', 'The ACC server went away and no new one answers; run acc server start');
      checkHandshake(state.health, options);
      return state.info;
    })().finally(() => {
      pending = undefined;
    }));
  const fetcher: typeof fetch = async (input, init) => {
    const original = new Request(input, init);
    const send = (info: DiscoveryInfo) => {
      const url = new URL(original.url);
      url.port = String(info.port);
      const headers = new Headers(original.headers);
      headers.set('authorization', `Bearer ${info.token}`);
      // A request built from the original keeps its method, body and signal; only the URL and the credential change.
      return fetch(new Request(new Request(url, original), { headers }));
    };
    try {
      return await send(current);
    } catch (error) {
      if (original.signal.aborted || original.method !== 'GET') throw error;
      current = await rediscover();
      return send(current);
    }
  };
  return createLocalServerClient(`http://127.0.0.1:${first.port}`, first.token, fetcher);
}

/**
 * Find the server of this ACC home and return a typed client. Discovery reads server.json and verifies the
 * server answers with that token. When nothing answers and `start` is given, start it once and wait up to
 * `startTimeoutMs`. Throws ServerClientError; never writes to stdout or stderr.
 */
export async function connectServer(options: ConnectOptions): Promise<ServerConnection> {
  const first = await probeOnce(options);
  if (first.kind === 'ok') return accept(first, options, false);
  if (first.kind === 'unauthorized') throw new ServerClientError('unauthorized', 'Local server rejected the credential in server.json; restart the server');
  if (!options.start) throw new ServerClientError('not-running', 'No ACC server is running for this home; run acc server start');

  try {
    await options.start();
  } catch (error) {
    throw new ServerClientError('start-failed', `Could not start the ACC server: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
  const deadline = Date.now() + (options.startTimeoutMs ?? 15_000);
  for (;;) {
    const state = await probeOnce(options);
    if (state.kind === 'ok') return accept(state, options, true);
    if (state.kind === 'unauthorized') throw new ServerClientError('unauthorized', 'Local server rejected the credential in server.json; restart the server');
    if (Date.now() >= deadline) throw new ServerClientError('start-timeout', 'The ACC server did not answer in time after it was started');
    await new Promise((resolve) => setTimeout(resolve, options.pollMs ?? 100));
  }
}

/** Like connectServer, but resolves null instead of throwing, for callers that fall back to direct access. */
export async function tryConnectServer(options: ConnectOptions): Promise<ServerConnection | null> {
  try {
    return await connectServer(options);
  } catch (error) {
    if (error instanceof ServerClientError) return null;
    throw error;
  }
}

/**
 * Spawn `node <accBin> server run` detached, with stdout and stderr appended to `<home>/logs/server.log`
 * and stdin closed, so nothing reaches the caller's stdio. The server lock keeps concurrent starters safe:
 * the losers exit and every caller ends up talking to the one winner.
 */
export function spawnDetachedServer(options: { home: string; accBin: string; idleExitMinutes?: number; node?: string }): () => void {
  return () => {
    const logs = path.join(options.home, 'logs');
    fs.mkdirSync(logs, { recursive: true, mode: 0o700 });
    const log = fs.openSync(path.join(logs, 'server.log'), 'a', 0o600);
    try {
      const child = spawn(options.node ?? process.execPath, [options.accBin, 'server', 'run', '--idle-exit', String(options.idleExitMinutes ?? 10)], {
        detached: true,
        stdio: ['ignore', log, log],
        windowsHide: true,
        env: { ...process.env, ACC_HOME: options.home },
      });
      child.on('error', () => undefined);
      child.unref();
    } finally {
      fs.closeSync(log);
    }
  };
}
