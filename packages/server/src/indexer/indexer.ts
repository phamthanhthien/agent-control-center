/**
 * File index for the local server: a bounded snapshot of path, mtime and size per configured root.
 *
 * Roots are scanned once at start, kept current from directory watcher events (debounced, only the changed paths are
 * stat'ed) and fully reconciled on a timer and after any watcher error, overflow or directory change. A failed scan
 * keeps the last good snapshot, marks it stale and retries with backoff. File contents are never read.
 */

export interface IndexRoot {
  /** Stable name such as `spool` or `registry`. */
  id: string;
  /** Absolute directory. */
  dir: string;
}

export interface IndexDirEntry {
  name: string;
  isDirectory: boolean;
  isFile: boolean;
}

export interface IndexStat {
  mtimeMs: number;
  size: number;
  isDirectory: boolean;
  isFile: boolean;
}

/** Filesystem access the indexer needs. Symlinks must be reported as neither a file nor a directory. */
export interface IndexFs {
  /** Throws with `code: 'ENOENT'` when the directory is gone. */
  readdir(dir: string): Promise<IndexDirEntry[]>;
  /** Resolves null when the path does not exist. Does not follow symlinks. */
  stat(file: string): Promise<IndexStat | null>;
}

export interface IndexWatchHandle {
  close(): void;
}

/** `relative` is null when the platform dropped detail (overflow); the indexer then rescans the whole root. */
export type IndexWatch = (dir: string, onEvent: (relative: string | null) => void, onError: (error: Error) => void) => IndexWatchHandle;

export interface IndexTimers {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export type IndexState = 'indexing' | 'ready' | 'stale' | 'error';
export type IndexRootState = 'indexing' | 'ready' | 'stale' | 'error' | 'missing';

export interface IndexEntry {
  /** Path relative to the root, with `/` separators. */
  path: string;
  mtimeMs: number;
  size: number;
}

export interface IndexRootStatus {
  id: string;
  state: IndexRootState;
  entries: number;
  scans: number;
  watching: boolean;
  /** True when the entry bound was hit and the snapshot is incomplete. */
  truncated: boolean;
  lastScanAt: string | null;
  lastError: string | null;
  /** Consecutive failed scans. */
  failures: number;
}

export interface IndexStatus {
  state: IndexState;
  /** Increases whenever any root's snapshot changed. */
  generation: number;
  entries: number;
  lastChangeAt: string | null;
  roots: IndexRootStatus[];
}

export interface IndexChangeEvent {
  type: 'index.change';
  root: string;
  generation: number;
  added: number;
  changed: number;
  removed: number;
  at: string;
}

export type IndexListener = (event: IndexChangeEvent) => void;

export interface IndexerOptions {
  roots: IndexRoot[];
  fs: IndexFs;
  /** Omit to run on periodic reconcile only. */
  watch?: IndexWatch;
  timers?: IndexTimers;
  now?: () => Date;
  /** Coalesce watcher events for this long before stat'ing the changed paths. Default 200 ms. */
  debounceMs?: number;
  /** Full rescan period. Default 60 s. */
  reconcileMs?: number;
  /** First retry delay after a failed scan; it doubles up to `maxBackoffMs`. Default 1 s. */
  backoffMs?: number;
  maxBackoffMs?: number;
  /** Entry bound per root. Default 50 000. */
  maxEntries?: number;
  /** Directory depth bound below the root. Default 12. */
  maxDepth?: number;
  platform?: NodeJS.Platform;
  /** Receives scan and watcher failure messages (never file names or contents). */
  onError?: (message: string) => void;
}

export interface Indexer {
  /** Scan every root, start watching and schedule the reconcile timer. Resolves after the first scan of each root. */
  start(): Promise<void>;
  stop(): void;
  /** Rescan every root now. Never throws: failures show in `status()`. */
  refresh(): Promise<void>;
  /** Entries of a root in path order. Empty for an unknown root. */
  entries(rootId: string): IndexEntry[];
  subscribe(listener: IndexListener): () => void;
  status(): IndexStatus;
}

interface Stored {
  path: string;
  mtimeMs: number;
  size: number;
}

interface RootRuntime {
  root: IndexRoot;
  entries: Map<string, Stored>;
  state: IndexRootState;
  scans: number;
  failures: number;
  truncated: boolean;
  lastScanAt: string | null;
  lastError: string | null;
  scanning: Promise<void> | undefined;
  rescanQueued: boolean;
  watcher: IndexWatchHandle | undefined;
  pending: Set<string>;
  debounce: unknown;
  retry: unknown;
}

const defaultTimers: IndexTimers = {
  setTimeout: (callback, ms) => {
    const handle = setTimeout(callback, ms);
    handle.unref();
    return handle;
  },
  clearTimeout: (handle) => clearTimeout(handle as NodeJS.Timeout),
};

export const DEFAULT_INDEX_RECONCILE_MS = 60_000;

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isMissing(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'ENOENT';
}

export function createIndexer(options: IndexerOptions): Indexer {
  const timers = options.timers ?? defaultTimers;
  const now = options.now ?? (() => new Date());
  const debounceMs = options.debounceMs ?? 200;
  const reconcileMs = options.reconcileMs ?? DEFAULT_INDEX_RECONCILE_MS;
  const backoffMs = options.backoffMs ?? 1000;
  const maxBackoffMs = options.maxBackoffMs ?? 300_000;
  const maxEntries = options.maxEntries ?? 50_000;
  const maxDepth = options.maxDepth ?? 12;
  const caseFold = (options.platform ?? process.platform) === 'win32';
  const listeners = new Set<IndexListener>();
  const runtimes = new Map<string, RootRuntime>();
  let generation = 0;
  let lastChangeAt: string | null = null;
  let started = false;
  let reconcileTimer: unknown;

  for (const root of options.roots) {
    runtimes.set(root.id, {
      root,
      entries: new Map(),
      state: 'indexing',
      scans: 0,
      failures: 0,
      truncated: false,
      lastScanAt: null,
      lastError: null,
      scanning: undefined,
      rescanQueued: false,
      watcher: undefined,
      pending: new Set(),
      debounce: undefined,
      retry: undefined,
    });
  }

  // Windows paths compare case-insensitively; the key folds case while the stored path keeps the spelling on disk.
  const keyOf = (relative: string) => (caseFold ? relative.toLowerCase() : relative);
  const normalize = (relative: string) =>
    relative
      .split(/[\\/]+/)
      .filter(Boolean)
      .join('/');

  const publish = (event: IndexChangeEvent) => {
    for (const listener of [...listeners]) {
      try {
        listener(event);
      } catch {
        // A broken subscriber must not stop indexing or the other subscribers.
      }
    }
  };

  const commit = (runtime: RootRuntime, next: Map<string, Stored>) => {
    let added = 0;
    let changed = 0;
    let removed = 0;
    for (const [key, entry] of next) {
      const previous = runtime.entries.get(key);
      if (!previous) added += 1;
      else if (previous.mtimeMs !== entry.mtimeMs || previous.size !== entry.size) changed += 1;
    }
    for (const key of runtime.entries.keys()) if (!next.has(key)) removed += 1;
    // One reference swap: readers see the old or the new snapshot, never a half-built one.
    runtime.entries = next;
    if (added + changed + removed === 0) return;
    generation += 1;
    lastChangeAt = now().toISOString();
    publish({ type: 'index.change', root: runtime.root.id, generation, added, changed, removed, at: lastChangeAt });
  };

  const walk = async (runtime: RootRuntime): Promise<{ entries: Map<string, Stored>; truncated: boolean }> => {
    const entries = new Map<string, Stored>();
    let truncated = false;
    const visit = async (dir: string, prefix: string, depth: number): Promise<void> => {
      const children = await options.fs.readdir(dir);
      for (const child of children) {
        if (truncated) return;
        const relative = prefix ? `${prefix}/${child.name}` : child.name;
        if (child.isDirectory) {
          if (depth < maxDepth) {
            try {
              await visit(joinPath(dir, child.name), relative, depth + 1);
            } catch (error) {
              // A directory that vanished or is unreadable mid-scan must not fail the whole scan.
              if (!isMissing(error) && !isDenied(error)) throw error;
            }
          }
        } else if (child.isFile) {
          if (entries.size >= maxEntries) {
            truncated = true;
            return;
          }
          const stat = await options.fs.stat(joinPath(dir, child.name)).catch((error: unknown) => {
            if (isDenied(error)) return null;
            throw error;
          });
          if (stat?.isFile) entries.set(keyOf(relative), { path: relative, mtimeMs: stat.mtimeMs, size: stat.size });
        }
      }
    };
    await visit(runtime.root.dir, '', 0);
    return { entries, truncated };
  };

  const scheduleRetry = (runtime: RootRuntime) => {
    timers.clearTimeout(runtime.retry);
    const delay = Math.min(backoffMs * 2 ** Math.max(0, runtime.failures - 1), maxBackoffMs);
    runtime.retry = timers.setTimeout(() => {
      runtime.retry = undefined;
      void scan(runtime);
    }, delay);
  };

  const runScan = async (runtime: RootRuntime) => {
    try {
      const { entries, truncated } = await walk(runtime);
      commit(runtime, entries);
      runtime.truncated = truncated;
      runtime.state = 'ready';
      runtime.failures = 0;
      runtime.lastError = null;
    } catch (error) {
      if (isMissing(error)) {
        // A deleted root is a valid state: nothing to index, and the reconcile timer notices when it returns.
        commit(runtime, new Map());
        runtime.truncated = false;
        runtime.state = 'missing';
        runtime.failures = 0;
        runtime.lastError = null;
      } else {
        runtime.failures += 1;
        runtime.lastError = messageOf(error);
        // Keep the last good snapshot and say it may be old.
        runtime.state = runtime.scans === 0 && runtime.entries.size === 0 ? 'error' : 'stale';
        options.onError?.(`index scan of ${runtime.root.id} failed: ${runtime.lastError}`);
        if (started) scheduleRetry(runtime);
      }
    } finally {
      runtime.scans += 1;
      runtime.lastScanAt = now().toISOString();
    }
  };

  const scan = (runtime: RootRuntime): Promise<void> => {
    if (runtime.scanning) {
      runtime.rescanQueued = true;
      return runtime.scanning;
    }
    // Pending path events are covered by the full scan that starts now.
    runtime.pending.clear();
    runtime.scanning = runScan(runtime).finally(() => {
      runtime.scanning = undefined;
      if (runtime.rescanQueued && started) {
        runtime.rescanQueued = false;
        void scan(runtime);
      }
    });
    return runtime.scanning;
  };

  const flush = async (runtime: RootRuntime) => {
    runtime.debounce = undefined;
    const paths = [...runtime.pending];
    runtime.pending.clear();
    if (paths.length === 0) return;
    if (runtime.scanning) {
      // A running scan may have missed these; scan again after it ends.
      runtime.rescanQueued = true;
      return;
    }
    const next = new Map(runtime.entries);
    try {
      for (const relative of paths) {
        const key = keyOf(relative);
        const stat = await options.fs.stat(joinPath(runtime.root.dir, relative));
        if (!stat) {
          next.delete(key);
          // A removed directory takes its files with it.
          const prefix = `${key}/`;
          for (const existing of [...next.keys()]) if (existing.startsWith(prefix)) next.delete(existing);
        } else if (stat.isDirectory) {
          // New or renamed directories hold files the event did not name.
          await scan(runtime);
          return;
        } else if (stat.isFile) {
          if (!next.has(key) && next.size >= maxEntries) {
            runtime.truncated = true;
            continue;
          }
          next.set(key, { path: next.get(key)?.path ?? relative, mtimeMs: stat.mtimeMs, size: stat.size });
        }
      }
      commit(runtime, next);
    } catch (error) {
      if (isDenied(error)) return; // Locked file: the periodic reconcile picks it up.
      options.onError?.(`index update of ${runtime.root.id} failed: ${messageOf(error)}`);
      await scan(runtime);
    }
  };

  const onWatchEvent = (runtime: RootRuntime, relative: string | null) => {
    if (!started) return;
    const clean = relative === null ? '' : normalize(relative);
    if (!clean) {
      void scan(runtime);
      return;
    }
    runtime.pending.add(clean);
    timers.clearTimeout(runtime.debounce);
    runtime.debounce = timers.setTimeout(() => void flush(runtime), debounceMs);
  };

  const attachWatcher = (runtime: RootRuntime) => {
    if (!options.watch || runtime.watcher || runtime.state === 'missing') return;
    try {
      runtime.watcher = options.watch(
        runtime.root.dir,
        (relative) => onWatchEvent(runtime, relative),
        (error) => {
          options.onError?.(`index watcher of ${runtime.root.id} failed: ${error.message}`);
          runtime.watcher?.close();
          runtime.watcher = undefined;
          // Events may have been lost: rescan, and the next reconcile tries to watch again.
          if (started) void scan(runtime);
        }
      );
    } catch (error) {
      runtime.watcher = undefined;
      options.onError?.(`index watcher of ${runtime.root.id} could not start: ${messageOf(error)}`);
    }
  };

  const reconcile = async () => {
    await Promise.all(
      [...runtimes.values()].map(async (runtime) => {
        await scan(runtime);
        attachWatcher(runtime);
      })
    );
  };

  const scheduleReconcile = () => {
    reconcileTimer = timers.setTimeout(() => {
      void reconcile().finally(() => {
        if (started) scheduleReconcile();
      });
    }, reconcileMs);
  };

  return {
    async start() {
      if (started) return;
      started = true;
      // Watch first so a change during the first scan is not lost; the scan clears events it already covers.
      for (const runtime of runtimes.values()) attachWatcher(runtime);
      await Promise.all([...runtimes.values()].map((runtime) => scan(runtime)));
      for (const runtime of runtimes.values()) attachWatcher(runtime);
      scheduleReconcile();
    },
    stop() {
      if (!started) return;
      started = false;
      timers.clearTimeout(reconcileTimer);
      for (const runtime of runtimes.values()) {
        timers.clearTimeout(runtime.debounce);
        timers.clearTimeout(runtime.retry);
        runtime.debounce = undefined;
        runtime.retry = undefined;
        runtime.pending.clear();
        runtime.watcher?.close();
        runtime.watcher = undefined;
      }
    },
    async refresh() {
      await reconcile();
    },
    entries(rootId) {
      const runtime = runtimes.get(rootId);
      if (!runtime) return [];
      return [...runtime.entries.values()].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)).map((e) => ({ ...e }));
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    status() {
      const roots = [...runtimes.values()].map<IndexRootStatus>((runtime) => ({
        id: runtime.root.id,
        state: runtime.state,
        entries: runtime.entries.size,
        scans: runtime.scans,
        watching: runtime.watcher !== undefined,
        truncated: runtime.truncated,
        lastScanAt: runtime.lastScanAt,
        lastError: runtime.lastError,
        failures: runtime.failures,
      }));
      let state: IndexState = 'ready';
      if (roots.some((r) => r.state === 'indexing')) state = 'indexing';
      else if (roots.some((r) => r.state === 'error')) state = 'error';
      else if (roots.some((r) => r.state === 'stale' || r.truncated)) state = 'stale';
      return { state, generation, entries: roots.reduce((sum, r) => sum + r.entries, 0), lastChangeAt, roots };
    },
  };
}

function joinPath(dir: string, name: string): string {
  const separator = dir.includes('\\') && !dir.includes('/') ? '\\' : '/';
  return dir.endsWith('/') || dir.endsWith('\\') ? `${dir}${name}` : `${dir}${separator}${name}`;
}

/** Permission and sharing violations (locked files on Windows) are skipped, not fatal. */
function isDenied(error: unknown): boolean {
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined;
  return code === 'EACCES' || code === 'EPERM' || code === 'EBUSY';
}
