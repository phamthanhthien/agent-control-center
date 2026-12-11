import { spawn } from 'node:child_process';
import { createLocalServerClient, type ExpectedServerIdentity } from '@acc/server/client';
import { homeIdFor } from '@acc/server/container';
import { readDiscovery, type DiscoveryInfo } from '@acc/server/discovery';

export type ServerClientErrorCode = 'unavailable' | 'timeout' | 'incompatible' | 'authentication' | 'startup';
export class ServerClientError extends Error {
  constructor(
    readonly code: ServerClientErrorCode,
    message: string,
    options?: ErrorOptions
  ) {
    super(message, options);
    this.name = 'ServerClientError';
  }
}
export interface ConnectOptions {
  home: string;
  expected: ExpectedServerIdentity;
  timeoutMs?: number;
  /** Start a detached server. A caller can inject this to control the installed CLI path. */
  start?: () => Promise<void> | void;
  /** Path to the installed acc JavaScript entry point, used if start is not supplied. */
  accBin?: string;
}

/** Spawn the existing server foreground command detached, without writing to the parent's stdout. */
export function startServerProcess(home: string, accBin: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [accBin, 'server', 'run'], {
      detached: true,
      windowsHide: true,
      stdio: 'ignore',
      env: { ...process.env, ACC_HOME: home },
    });
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
}

async function handshake(info: DiscoveryInfo, expected: ExpectedServerIdentity, timeoutMs: number) {
  let response: Response;
  try {
    response = await fetch(`http://127.0.0.1:${info.port}/api/v1/health`, {
      headers: { authorization: `Bearer ${info.token}` },
      signal: AbortSignal.timeout(Math.max(1, timeoutMs)),
    });
  } catch (cause) {
    throw new ServerClientError('unavailable', 'Local server is unavailable', { cause });
  }
  if (response.status === 401 || response.status === 403) throw new ServerClientError('authentication', 'Local server authentication failed');
  if (!response.ok) throw new ServerClientError('unavailable', `Local server health check failed (${response.status})`);
  let health: unknown;
  try {
    health = await response.json();
  } catch (cause) {
    throw new ServerClientError('incompatible', 'Invalid local server health response', { cause });
  }
  if (!health || typeof health !== 'object') throw new ServerClientError('incompatible', 'Invalid local server health response');
  const identity = health as Record<string, unknown>;
  for (const field of ['apiVersion', 'schemaVersion', 'appVersion', 'homeId'] as const) {
    if (identity[field] !== expected[field]) throw new ServerClientError('incompatible', `Local server ${field} mismatch; restart the server`);
  }
  if (identity.status !== 'ok' || identity.instanceId !== info.instanceId || info.version !== identity.appVersion) {
    throw new ServerClientError('incompatible', 'Local server identity mismatch; restart the server');
  }
  return createLocalServerClient(`http://127.0.0.1:${info.port}`, info.token);
}

/** Discover and authenticate a server, optionally starting it once and waiting within a bounded deadline. */
export async function connectServer(options: ConnectOptions) {
  if (options.expected.homeId !== homeIdFor(options.home)) throw new ServerClientError('incompatible', 'Expected identity belongs to another ACC home');
  const timeoutMs = options.timeoutMs ?? 15_000;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new RangeError('timeoutMs must be positive');
  const deadline = Date.now() + timeoutMs;
  const starter = options.start ?? (options.accBin ? () => startServerProcess(options.home, options.accBin!) : undefined);
  let started = false;
  while (Date.now() < deadline) {
    const info = readDiscovery(options.home);
    if (info) {
      try {
        return await handshake(info, options.expected, deadline - Date.now());
      } catch (error) {
        if (!(error instanceof ServerClientError) || error.code !== 'unavailable') throw error;
      }
    }
    if (!starter) throw new ServerClientError('unavailable', 'Local server is not running');
    if (!started) {
      started = true;
      let timer: NodeJS.Timeout | undefined;
      try {
        await Promise.race([
          Promise.resolve().then(starter),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new ServerClientError('timeout', 'Local server startup timed out')), Math.max(1, deadline - Date.now()));
          }),
        ]);
      } catch (cause) {
        if (cause instanceof ServerClientError) throw cause;
        throw new ServerClientError('startup', 'Could not start the local server', { cause });
      } finally {
        clearTimeout(timer);
      }
    }
    await new Promise((resolve) => setTimeout(resolve, Math.min(100, Math.max(1, deadline - Date.now()))));
  }
  throw new ServerClientError('timeout', 'Local server startup timed out');
}
