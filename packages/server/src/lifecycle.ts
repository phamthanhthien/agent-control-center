import { randomBytes } from 'node:crypto';
import { withIngestLock, type IngestResult } from '@acc/db';
import { serve } from '@hono/node-server';
import type { AcpServices } from './acp.js';
import type { ConsoleServices } from './console.js';
import type { DashboardServices } from './dashboard.js';
import type { FlowServices } from './flow.js';
import type { ConfigFileServices } from './config-files.js';
import type { HomeServices } from './homes.js';
import type { SetupServices } from './setup.js';
import type { PackageServices } from './packages.js';
import type { InstallServices } from './install.js';
import type { AuditServices } from './audit.js';
import { createApp, type CliServices, type McpServices, type WriteServices } from './app.js';
import type { ReadCacheStats } from './cache.js';
import type { IndexChangeEvent, IndexStatus } from './indexer/indexer.js';
import type { ReadServices } from './reads.js';
import type { ServerContainer } from './container.js';
import { createIndexer, type IndexRoot, type Indexer, type IndexFs, type IndexWatch } from './indexer/indexer.js';
import type { LiveHub } from './live/hub.js';
import type { LiveStream } from './live/stream.js';
import { createIngester, type Ingester, type SpoolIngest } from './ingest/ingester.js';
import { acquireServerLock, removeDiscovery, writeDiscovery, type ServerLock } from './discovery.js';

export interface StartOptions {
  /** Exit after this many ms without an authenticated request. 0 or undefined disables idle exit. */
  idleExitMs?: number;
  /** Called once when the server stops itself (shutdown request or idle exit), after the socket closed. */
  onStopped?: (reason: 'shutdown' | 'idle') => void;
  /** Redacted one-line request log sink (method, path, status). */
  log?: (line: string) => void;
  /** Handler of POST /api/v1/ingest/once. */
  ingestOnce?: () => IngestResult | null;
  /** Handlers of the read routes. */
  reads?: ReadServices;
  /** Live stream behind GET /api/v1/live/stream. */
  live?: LiveStream;
  /** Handlers of the MCP routes (resume_context, save_handoff, find_repo). */
  mcp?: McpServices;
  /** Handlers of the dashboard view routes (overview, hook health). */
  dashboard?: DashboardServices;
  /** Handlers of the setup routes (machines, onboarding). */
  setup?: SetupServices;
  /** Handlers of the Settings > Config files routes (copies, diff, restore). */
  configFiles?: ConfigFileServices;
  /** Handlers of the Architecture and Spec Kit flow routes. */
  flow?: FlowServices;
  /** Handlers of the home repo routes (Settings > Homes, the Home line of a workspace). */
  homes?: HomeServices;
  /** Handlers of the Library > Packages routes (installed, trash, versions). */
  packages?: PackageServices;
  /** Handlers of the Library Quick install routes (prepare, confirm). */
  install?: InstallServices;
  /** Handlers of the rules audit routes (Library > Rules > Audit). */
  audit?: AuditServices;
  /** Agents page (ACP) services. While they run an agent, the server does not exit when idle. */
  acp?: AcpServices;
  /** Console services (Changes, Run dock, Children, Side chat, worktree actions). */
  console?: ConsoleServices;
  /** Handlers of the CLI routes (sync, status and workspace database operations). */
  cli?: CliServices;
  /** Handlers of the mutation routes (budget limits). */
  writes?: WriteServices;
  /** Index status shown in /health. */
  indexStatus?: () => IndexStatus;
  /** Read cache counters shown in /health. */
  cacheStats?: () => ReadCacheStats;
  /** Request body cap in bytes (default 1 MiB; Quick install prepare needs up to ~70 MiB). */
  maxBodyBytes?: number;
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
    // An agent that works keeps the server up even when no page asks anything; the check runs again a period later.
    idleTimer = setTimeout(() => ((options.acp?.liveHosts() ?? 0) > 0 ? armIdle() : stop('idle')), options.idleExitMs);
    idleTimer.unref();
  };
  const app = createApp(container, token, {
    onActivity: armIdle,
    onShutdown: () => stop('shutdown'),
    port: () => bound.port,
    log: options.log,
    ingestOnce: options.ingestOnce,
    reads: options.reads,
    live: options.live,
    mcp: options.mcp,
    dashboard: options.dashboard,
    setup: options.setup,
    configFiles: options.configFiles,
    flow: options.flow,
    homes: options.homes,
    packages: options.packages,
    install: options.install,
    audit: options.audit,
    acp: options.acp,
    console: options.console,
    cli: options.cli,
    writes: options.writes,
    indexStatus: options.indexStatus,
    cacheStats: options.cacheStats,
    maxBodyBytes: options.maxBodyBytes,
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

const emptyResult = (): IngestResult => ({
  files: 0,
  events: 0,
  sessions: 0,
  duplicates: 0,
  malformed: 0,
  droppedUnregistered: 0,
  ignoredGhosts: 0,
  spoolOverflow: false,
  matchedMcpCalls: 0,
  pruned: null,
});

/** One pass under the advisory lock; when another process holds it, the pass is skipped and reports nothing new. */
export function lockedIngest(home: string, pass: SpoolIngest): SpoolIngest {
  return () => {
    const outcome = withIngestLock(home, pass);
    return outcome.ran ? outcome.value : emptyResult();
  };
}

export interface RunOptions extends Omit<StartOptions, 'onStopped' | 'ingestOnce' | 'live'> {
  /** Live stream and its hub: an ingest commit or a spool change makes the hub check the database now. */
  live?: { stream: LiveStream; hub: LiveHub };
  home: string;
  /** One spool pass. When set, the server owns ingest: a reconcile timer plus the ingest route, under the advisory lock. */
  ingest?: SpoolIngest;
  watchdog?: (now: number) => boolean;
  /** Reconcile period in ms (default 15 s). */
  reconcileMs?: number;
  /** Roots to index (spool, registry). Omit to run without a file index. */
  index?: { roots: IndexRoot[]; fs: IndexFs; watch?: IndexWatch; reconcileMs?: number; debounceMs?: number };
  appVersion: string;
  /** Called with every file index change, for example to move a cache generation. */
  onIndexChange?: (event: IndexChangeEvent) => void;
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
  let ingester: Ingester | undefined;
  let indexer: Indexer | undefined;
  let unsubscribeIndex: (() => void) | undefined;
  let unsubscribeLive: (() => void) | undefined;
  const onSignal = () => {
    void running?.close().finally(() => done('signal'));
  };
  try {
    if (options.ingest || options.watchdog) {
      ingester = createIngester({
        ingest: options.ingest ? lockedIngest(options.home, options.ingest) : emptyResult,
        now: container.now,
        afterPass: options.watchdog,
        intervalMs: options.reconcileMs,
        onError: (message) => options.log?.('ingest failed: ' + message),
      });
    }
    if (options.index) {
      indexer = createIndexer({ ...options.index, onError: (message) => options.log?.(message) });
    }
    const activeIndexer = indexer;
    running = await startServer(container, {
      indexStatus: activeIndexer ? () => activeIndexer.status() : undefined,
      cacheStats: options.cacheStats,
      idleExitMs: options.idleExitMs,
      log: options.log,
      reads: options.reads,
      live: options.live?.stream,
      mcp: options.mcp,
      dashboard: options.dashboard,
      setup: options.setup,
      configFiles: options.configFiles,
      flow: options.flow,
      homes: options.homes,
      packages: options.packages,
      install: options.install,
      audit: options.audit,
      acp: options.acp,
      console: options.console,
      cli: options.cli,
      writes: options.writes,
      maxBodyBytes: options.maxBodyBytes,
      ingestOnce: options.ingest && ingester ? () => ingester?.ingestOnce() ?? null : undefined,
      onStopped: (reason) => done(reason),
    });
    writeDiscovery(options.home, {
      port: running.port,
      pid: process.pid,
      startedAt: container.now().toISOString(),
      instanceId: container.health.instanceId,
      version: options.appVersion,
      token: running.token,
      homeId: container.health.homeId,
    });
    if (options.live && ingester) unsubscribeLive = ingester.subscribe(() => options.live?.hub.notify());
    ingester?.start();
    if (indexer) {
      // A changed spool file asks for a pass now; the timer remains the safety net for missed events.
      const spoolIngester = ingester;
      unsubscribeIndex = indexer.subscribe((event) => {
        options.onIndexChange?.(event);
        if (event.root === 'spool') spoolIngester?.ingestOnce();
      });
      void indexer.start();
    }
    process.once('SIGINT', onSignal);
    process.once('SIGTERM', onSignal);
    return await finished;
  } finally {
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
    unsubscribeIndex?.();
    unsubscribeLive?.();
    indexer?.stop();
    ingester?.stop();
    // Agents end with server-stop, so their sessions can be resumed by the next server.
    await options.acp?.shutdown().catch(() => undefined);
    await running?.close().catch(() => undefined);
    await options.mcp?.gateway?.close().catch(() => undefined);
    removeDiscovery(options.home, container.health.instanceId);
    options.cleanup?.();
    lock.release();
  }
}
