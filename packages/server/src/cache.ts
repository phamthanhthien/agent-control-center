import { existsSync } from 'node:fs';
import { closeDatabase, openDatabase, type AccDatabase } from '@acc/db';

/**
 * Generation-keyed read cache.
 *
 * Entries are valid for one generation string. When the generation changes (a commit by any other connection,
 * a file index change, an explicit invalidation) every entry is dropped, and fills that started under the old
 * generation are returned to their waiters but never stored. Entries also expire after `maxAgeMs`, so a missed
 * signal or a time-dependent result cannot stay stale for long. One cache serves one ACC home: it is created
 * per read-service instance and never shared across homes.
 */
export interface ReadCacheStats {
  hits: number;
  misses: number;
  /** Callers that joined a fill that was already running. */
  coalesced: number;
  /** Times the generation changed or an explicit invalidation dropped entries. */
  invalidations: number;
  /** Entries dropped because they were older than maxAgeMs. */
  expired: number;
  /** Entries dropped to stay under maxEntries. */
  evictions: number;
  /** Fills that threw (never cached). */
  errors: number;
  entries: number;
  generation: string;
}

export interface ReadCache {
  /** Return the cached value for `key`, or run `load` once (concurrent callers share it) and cache a cacheable result. */
  get<T>(key: string, load: () => Promise<T>, cacheable?: (value: T) => boolean): Promise<T>;
  /** Drop entries whose key starts with `prefix`, or all entries when omitted. */
  invalidate(prefix?: string): void;
  stats(): ReadCacheStats;
}

export interface ReadCacheOptions {
  /** Current generation. Called on every get, so it must be cheap. */
  generation: () => string;
  now?: () => number;
  /** Longest an entry may be served (default 10 s). */
  maxAgeMs?: number;
  /** Most entries kept; the oldest entry goes first (default 200). */
  maxEntries?: number;
}

export const DEFAULT_CACHE_MAX_AGE_MS = 10_000;
export const DEFAULT_CACHE_MAX_ENTRIES = 200;

interface Entry {
  value: unknown;
  storedAt: number;
}

export function createReadCache(options: ReadCacheOptions): ReadCache {
  const now = options.now ?? (() => Date.now());
  const maxAgeMs = options.maxAgeMs ?? DEFAULT_CACHE_MAX_AGE_MS;
  const maxEntries = options.maxEntries ?? DEFAULT_CACHE_MAX_ENTRIES;
  const entries = new Map<string, Entry>();
  const fills = new Map<string, Promise<unknown>>();
  const counters = { hits: 0, misses: 0, coalesced: 0, invalidations: 0, expired: 0, evictions: 0, errors: 0 };
  let current = options.generation();
  /** Bumped on every drop so a fill that started earlier knows its result is stale. */
  let epoch = 0;

  function dropAll() {
    if (entries.size > 0 || fills.size > 0) counters.invalidations += 1;
    entries.clear();
    fills.clear();
    epoch += 1;
  }

  function sync() {
    const next = options.generation();
    if (next !== current) {
      current = next;
      dropAll();
    }
  }

  return {
    async get<T>(key: string, load: () => Promise<T>, cacheable: (value: T) => boolean = () => true): Promise<T> {
      sync();
      const hit = entries.get(key);
      if (hit) {
        if (now() - hit.storedAt <= maxAgeMs) {
          counters.hits += 1;
          return hit.value as T;
        }
        entries.delete(key);
        counters.expired += 1;
      }
      const running = fills.get(key);
      if (running) {
        counters.coalesced += 1;
        return running as Promise<T>;
      }
      counters.misses += 1;
      const startedEpoch = epoch;
      // Run load now (so callers can control it), but turn a synchronous throw into a rejection.
      let started: Promise<T>;
      try {
        started = Promise.resolve(load());
      } catch (error) {
        started = Promise.reject(error instanceof Error ? error : new Error(String(error)));
      }
      const fill: Promise<T> = started
        .then((value) => {
          if (startedEpoch === epoch && cacheable(value)) {
            entries.delete(key);
            entries.set(key, { value, storedAt: now() });
            while (entries.size > maxEntries) {
              const oldest = entries.keys().next().value;
              if (oldest === undefined) break;
              entries.delete(oldest);
              counters.evictions += 1;
            }
          }
          return value;
        })
        .catch((error: unknown) => {
          counters.errors += 1;
          throw error;
        })
        .finally(() => {
          if (fills.get(key) === fill) fills.delete(key);
        });
      fills.set(key, fill);
      return fill;
    },
    invalidate(prefix) {
      if (prefix === undefined) {
        dropAll();
        return;
      }
      let dropped = false;
      for (const key of [...entries.keys()]) {
        if (key.startsWith(prefix)) {
          entries.delete(key);
          dropped = true;
        }
      }
      for (const key of [...fills.keys()]) {
        if (key.startsWith(prefix)) {
          fills.delete(key);
          dropped = true;
        }
      }
      if (dropped) {
        counters.invalidations += 1;
        // Any fill that started earlier must not store its result: it may have read data this call meant to drop.
        epoch += 1;
      }
    },
    stats: () => ({ ...counters, entries: entries.size, generation: current }),
  };
}

/**
 * Reads `PRAGMA data_version` from a dedicated read-only connection. The value changes whenever another
 * connection commits to the file, so it catches the server's own ingest passes and any direct writer
 * (web app, CLI) during the migration. Writes made through this probe's own connection do not exist.
 */
export interface DataVersionProbe {
  /** Current marker: the data version, `none` while the file is missing, or a changing `error-N` after a failure. */
  read(): string;
  close(): void;
}

export function createDataVersionProbe(
  file: string,
  open: (file: string) => AccDatabase = (f) => openDatabase(f, { migrate: false, readOnly: true })
): DataVersionProbe {
  let db: AccDatabase | undefined;
  let failures = 0;
  return {
    read() {
      try {
        if (!existsSync(file)) {
          if (db) {
            closeDatabase(db);
            db = undefined;
          }
          return 'none';
        }
        db ??= open(file);
        const row = db.$sqlite.prepare('PRAGMA data_version').get() as { data_version: number } | undefined;
        return String(row?.data_version ?? 'unknown');
      } catch {
        // Never serve cached data while the probe cannot tell: each failure is a new generation.
        if (db) {
          try {
            closeDatabase(db);
          } catch {
            // Already unusable.
          }
          db = undefined;
        }
        failures += 1;
        return `error-${failures}`;
      }
    },
    close() {
      if (db) closeDatabase(db);
      db = undefined;
    },
  };
}

/** Combine the database data version with the file index generation into one cache generation. */
export function combineGeneration(parts: { dataVersion: () => string; indexGeneration?: () => number }): () => string {
  return () => `${parts.dataVersion()}|${parts.indexGeneration?.() ?? 0}`;
}
