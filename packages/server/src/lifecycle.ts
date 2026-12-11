import { randomBytes } from 'node:crypto';
import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import type { ServerContainer } from './container.js';
import { acquireServerLock, removeDiscovery, writeDiscovery, type ServerLock } from './discovery.js';

export interface StartOptions {
  /** Exit after this many ms without an authenticated request. 0 or undefined disables idle exit. */
  idleExitMs?: number;
  /** Called once when the server stops itself (shutdown request or idle exit), after the socket closed. */
  onStopped?: (reason: 'shutdown' | 'idle') => void;
  /** Redacted one-line request log sink (method, path, status). */
  log?: (line: string) => void;
}

export async function startServer(container: ServerContainer, options: StartOptions = {}) {
  const token = randomBytes(32).toString('base64url');
  let idleTimer: NodeJS.Timeout | undefined;
  let closing: Promise<void> | undefined;
  const bound: { port?: number } = {};
  const close = () => {
    clearTimeout(idleTimer);
    closing ??= new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
      if ('closeAllConnections' in server) server.closeAllConnections();
    });
    return closing;
  };
  const stop = (reason: 'shutdown' | 'idle') => {
    void close().then(() => options.onStopped?.(reason));
  };
  const armIdle = () => {
    if (!options.idleExitMs) return;
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => stop('idle'), options.idleExitMs);
    idleTimer.unref();
  };
  const app = createApp(container, token, {
    onActivity: armIdle,
    onShutdown: () => stop('shutdown'),
    port: () => bound.port,
    log: options.log,
  });
  const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 });
  await new Promise<void>((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Server did not bind to TCP');
  bound.port = address.port;
  armIdle();
  return { port: address.port, token, close };
}

export interface RunOptions extends Omit<StartOptions, 'onStopped'> {
  home: string;
  appVersion: string;
  /** Run before the server stops listening for good, for example to close the database. */
  cleanup?: () => void;
}

/**
 * Run the server for one ACC home until it is stopped: take the lock, listen on loopback, publish server.json,
 * and on exit remove server.json and release the lock. Resolves with the reason it stopped.
 */
export async function runServer(container: ServerContainer, options: RunOptions): Promise<'shutdown' | 'idle' | 'signal'> {
  const lock: ServerLock = acquireServerLock(options.home);
  let done: (reason: 'shutdown' | 'idle' | 'signal') => void = () => undefined;
  const finished = new Promise<'shutdown' | 'idle' | 'signal'>((resolve) => (done = resolve));
  let running: Awaited<ReturnType<typeof startServer>> | undefined;
  const onSignal = () => {
    void running?.close().finally(() => done('signal'));
  };
  try {
    running = await startServer(container, { idleExitMs: options.idleExitMs, onStopped: (reason) => done(reason) });
    writeDiscovery(options.home, {
      port: running.port,
      pid: process.pid,
      startedAt: container.now().toISOString(),
      instanceId: container.health.instanceId,
      version: options.appVersion,
      token: running.token,
      homeId: container.health.homeId,
    });
    process.once('SIGINT', onSignal);
    process.once('SIGTERM', onSignal);
    return await finished;
  } finally {
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
    await running?.close().catch(() => undefined);
    removeDiscovery(options.home, container.health.instanceId);
    options.cleanup?.();
    lock.release();
  }
}
