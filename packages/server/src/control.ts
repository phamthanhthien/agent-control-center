import type { IngestResult } from '@acc/db';
import { createLocalServerClient } from './client.js';
import { readDiscovery, defaultLockProbe, type DiscoveryInfo, type LockProbe } from './discovery.js';

export type ServerState = { running: false; reason: 'not-started' | 'stale' } | { running: true; info: DiscoveryInfo; status: Record<string, unknown> };

async function call(info: DiscoveryInfo, route: string, method: 'GET' | 'POST', timeoutMs: number): Promise<Response> {
  return fetch(`http://127.0.0.1:${info.port}${route}`, {
    method,
    headers: { authorization: `Bearer ${info.token}` },
    signal: AbortSignal.timeout(timeoutMs),
  });
}

/** Ask the server of this home for its status. A discovery file with no live answer counts as stale. */
export async function serverStatus(home: string, probe: LockProbe = defaultLockProbe, timeoutMs = 2000): Promise<ServerState> {
  const info = readDiscovery(home);
  if (!info) return { running: false, reason: 'not-started' };
  if (!probe.isAlive(info.pid)) return { running: false, reason: 'stale' };
  try {
    const response = await call(info, '/api/v1/server/status', 'GET', timeoutMs);
    if (!response.ok) return { running: false, reason: 'stale' };
    const status = (await response.json()) as Record<string, unknown>;
    if (status.instanceId !== info.instanceId) return { running: false, reason: 'stale' };
    return { running: true, info, status };
  } catch {
    return { running: false, reason: 'stale' };
  }
}

/** Stop the server through the authenticated shutdown endpoint and wait until it has gone. Returns false when none ran. */
export async function stopServer(home: string, options: { timeoutMs?: number; probe?: LockProbe } = {}): Promise<boolean> {
  const probe = options.probe ?? defaultLockProbe;
  const state = await serverStatus(home, probe);
  if (!state.running) return false;
  const response = await call(state.info, '/api/v1/server/shutdown', 'POST', 2000);
  if (response.status !== 202) throw new Error(`Server refused to stop (${response.status})`);
  const deadline = Date.now() + (options.timeoutMs ?? 10_000);
  while (Date.now() < deadline) {
    const current = readDiscovery(home);
    if (!current || current.instanceId !== state.info.instanceId) return true;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('Server did not stop in time');
}

/**
 * Wait until a server for this home answers its status route. Returns the state once running, or throws after the timeout.
 */
export async function waitForServer(home: string, timeoutMs = 15_000): Promise<Extract<ServerState, { running: true }>> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const state = await serverStatus(home);
    if (state.running) return state;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('Server did not become ready in time');
}

/**
 * Ask the running server of this home to run one spool pass now. Returns the result, or null when no server answers
 * (not started, stale, busy, refused or too slow), so the caller falls back to ingesting itself.
 */
export async function requestServerIngest(home: string, options: { probe?: LockProbe; timeoutMs?: number } = {}): Promise<IngestResult | null> {
  const info = readDiscovery(home);
  if (!info || !(options.probe ?? defaultLockProbe).isAlive(info.pid)) return null;
  try {
    const response = await call(info, '/api/v1/ingest/once', 'POST', options.timeoutMs ?? 30_000);
    if (!response.ok) return null;
    const body = (await response.json()) as { ran?: boolean; result?: IngestResult | null };
    return body.ran && body.result ? body.result : null;
  } catch {
    return null;
  }
}

/**
 * Run `read` with a typed client of the running server of this home. Returns null when no server answers
 * (not started, stale, refused, too slow, or a response that is not OK), so the caller reads directly.
 */
export async function withServerClient<T>(
  home: string,
  read: (client: ReturnType<typeof createLocalServerClient>) => Promise<Response>,
  options: { probe?: LockProbe; timeoutMs?: number } = {}
): Promise<T | null> {
  const info = readDiscovery(home);
  if (!info || !(options.probe ?? defaultLockProbe).isAlive(info.pid)) return null;
  try {
    const client = createLocalServerClient(`http://127.0.0.1:${info.port}`, info.token);
    const response = await Promise.race([
      read(client),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), options.timeoutMs ?? 5000).unref()),
    ]);
    if (!response.ok) return null;
    return (await response.json()) as T;
  } catch {
    return null;
  }
}

/** Where the server of this home listens and the credential for it, or null when none is running. For the dashboard's same-origin proxy. */
export function serverEndpoint(home: string, probe: LockProbe = defaultLockProbe): { url: string; token: string } | null {
  const info = readDiscovery(home);
  if (!info || !probe.isAlive(info.pid)) return null;
  return { url: `http://127.0.0.1:${info.port}`, token: info.token };
}
