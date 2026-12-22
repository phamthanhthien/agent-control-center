import type { IngestResult } from '@acc/db';

/** One pass over the spool. The production implementation wraps `ingestSpool` from `@acc/db`. */
export type SpoolIngest = () => IngestResult;

/** Published after a pass committed at least one spool file or event. */
export interface IngestCommitEvent {
  type: 'ingest.commit';
  at: string;
  result: IngestResult;
}

export type IngestListener = (event: IngestCommitEvent) => void;

export interface IngestScheduler {
  setInterval(callback: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
}

export interface IngesterOptions {
  ingest: SpoolIngest;
  now?: () => Date;
  /** Reconcile alerts after each committed pass, including empty passes that advance the clock. */
  afterPass?: (now: number) => boolean;
  /** Defaults to the global timers; the interval handle is unref'ed so it never keeps the process alive. */
  scheduler?: IngestScheduler;
  /** Reconcile period. Default 15 s. */
  intervalMs?: number;
  /** Receives the error message of a failed pass. Never receives spool content. */
  onError?: (message: string) => void;
}

export interface IngesterStatus {
  running: boolean;
  passes: number;
  failures: number;
  events: number;
  duplicates: number;
  malformed: number;
  lastRunAt: string | null;
  lastError: string | null;
}

export interface Ingester {
  /** Run one pass now. Never throws: a failed pass is recorded and the spool files stay for the next pass. */
  ingestOnce(): IngestResult | null;
  /** Run a first pass and then reconcile on a timer. Calling it twice is a no-op. */
  start(): void;
  stop(): void;
  /** Register a listener for commit events. Returns the unsubscribe function. */
  subscribe(listener: IngestListener): () => void;
  status(): IngesterStatus;
}

const defaultScheduler: IngestScheduler = {
  setInterval: (callback, ms) => {
    const handle = setInterval(callback, ms);
    handle.unref();
    return handle;
  },
  clearInterval: (handle) => clearInterval(handle as NodeJS.Timeout),
};

export const DEFAULT_RECONCILE_MS = 15_000;

export function createIngester(options: IngesterOptions): Ingester {
  const now = options.now ?? (() => new Date());
  const scheduler = options.scheduler ?? defaultScheduler;
  const listeners = new Set<IngestListener>();
  const state: IngesterStatus = {
    running: false,
    passes: 0,
    failures: 0,
    events: 0,
    duplicates: 0,
    malformed: 0,
    lastRunAt: null,
    lastError: null,
  };
  let timer: unknown;
  let started = false;
  let inPass = false;

  const publish = (event: IngestCommitEvent) => {
    for (const listener of [...listeners]) {
      try {
        listener(event);
      } catch {
        // A broken subscriber must not stop ingestion or the other subscribers.
      }
    }
  };

  const ingestOnce = (): IngestResult | null => {
    if (inPass) return null;
    inPass = true;
    state.lastRunAt = now().toISOString();
    try {
      const result = options.ingest();
      state.passes += 1;
      state.events += result.events;
      state.duplicates += result.duplicates;
      state.malformed += result.malformed;
      state.lastError = null;
      let alertsChanged = false;
      try {
        alertsChanged = options.afterPass?.(now().getTime()) ?? false;
      } catch (error) {
        options.onError?.('watchdog: ' + (error instanceof Error ? error.message : String(error)));
      }
      // Publish only after the ingest and alert writes committed.
      if (result.files > 0 || result.events > 0 || alertsChanged) publish({ type: 'ingest.commit', at: state.lastRunAt, result });
      return result;
    } catch (error) {
      state.failures += 1;
      state.lastError = error instanceof Error ? error.message : String(error);
      options.onError?.(state.lastError);
      return null;
    } finally {
      inPass = false;
    }
  };

  return {
    ingestOnce,
    start() {
      if (started) return;
      started = true;
      state.running = true;
      ingestOnce();
      timer = scheduler.setInterval(ingestOnce, options.intervalMs ?? DEFAULT_RECONCILE_MS);
    },
    stop() {
      if (!started) return;
      started = false;
      state.running = false;
      scheduler.clearInterval(timer);
      timer = undefined;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    status: () => ({ ...state }),
  };
}
