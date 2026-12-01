import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DatabaseSync } from 'node:sqlite';
import type { AccDatabase } from '../../client.js';

/*
 * The sqlite-vec side of hybrid search (docs/spec-memory.md §14 Q12). The extension is loaded when the database opens; when
 * it cannot be loaded (no prebuilt binary, a Node without extension support) every vector function reports "not ready" and
 * the callers fall back to BM25. `memory_embeddings` (plain SQLite) records what was embedded, so it works either way.
 */

const VEC_PACKAGE = 'sqlite-vec';
export const VECTOR_DIM = 384;
export const VECTOR_MODEL = 'Xenova/multilingual-e5-small';

export interface VecStatus {
  /** The extension is loaded and the `memory_vec` table exists on this connection. */
  ready: boolean;
  version: string | null;
  error: string | null;
}

const statuses = new WeakMap<DatabaseSync, VecStatus>();

type NodeRequire = (id: string) => unknown;

/**
 * A `require` that resolves like plain Node. Turbopack replaces `createRequire(...)(name)` with a throwing stub when the name
 * is not a literal ("Cannot find module as expression is too dynamic"), so `createRequire` is taken from the runtime through
 * `process.getBuiltinModule`, which no bundler rewrites. The resolve base is the real on-disk package when the bundler has
 * rewritten `import.meta.url` to a virtual path.
 */
export function nativeRequire(from: string = import.meta.url): NodeRequire {
  const { createRequire } = process.getBuiltinModule('node:module');
  const bases: string[] = [];
  const add = (base: string | null): void => {
    if (base && path.isAbsolute(base) && !bases.includes(base)) bases.push(base);
  };
  const toPath = (url: string): string | null => {
    try {
      return url.startsWith('file:') ? fileURLToPath(url) : url;
    } catch {
      return null;
    }
  };
  // 1. The require base the caller passed, 2. the location of this module (the bundle in the published package).
  add(toPath(from));
  add(toPath(import.meta.url));
  // 3. The published package's own package.json: sqlite-vec is installed next to it or in its node_modules.
  for (const file of [toPath(from), toPath(import.meta.url)]) {
    const pkg = file ? publishedPackageJson(file) : null;
    if (pkg) add(pkg);
  }
  add(path.join(process.cwd(), 'noop.js'));
  let lastError: unknown;
  for (const base of bases) {
    const req = createRequire(base) as NodeRequire & { resolve(id: string): string };
    try {
      req.resolve(VEC_PACKAGE);
      return req;
    } catch (error) {
      lastError = error;
    }
  }
  // 4. The workspace layout covers a bundle whose own location is not on disk.
  const root = path.resolve(/* turbopackIgnore: true */ process.cwd(), existsSync(path.join(process.cwd(), 'packages', 'db')) ? '.' : '../..');
  const req = createRequire(path.join(root, 'packages', 'db', 'package.json')) as NodeRequire & { resolve(id: string): string };
  try {
    req.resolve(VEC_PACKAGE);
    return req;
  } catch {
    throw lastError instanceof Error ? lastError : new Error(`Cannot resolve ${VEC_PACKAGE}`);
  }
}

/** Name of the published CLI package. Its `package.json` marks the folder sqlite-vec is installed for. */
export const PUBLISHED_PACKAGE = '@phamthanhthien/acc';

/** Walk up from a file inside the published package to that package's `package.json`, or null outside of it. */
export function publishedPackageJson(file: string): string | null {
  let dir = path.dirname(file);
  for (;;) {
    const candidate = path.join(dir, 'package.json');
    try {
      if (existsSync(candidate) && (JSON.parse(readFileSync(candidate, 'utf8')) as { name?: unknown }).name === PUBLISHED_PACKAGE) return candidate;
    } catch {
      // An unreadable package.json is not the one we look for.
    }
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/** Load sqlite-vec into a connection opened with `allowExtension: true` and create `memory_vec`. Never throws. */
export function loadVectorExtension(sqlite: DatabaseSync): VecStatus {
  let status: VecStatus;
  try {
    const vec = nativeRequire()(VEC_PACKAGE) as { load(db: DatabaseSync): void };
    vec.load(sqlite);
    sqlite.exec(`CREATE VIRTUAL TABLE IF NOT EXISTS memory_vec USING vec0(embedding float[${VECTOR_DIM}] distance_metric=cosine)`);
    const row = sqlite.prepare('SELECT vec_version() AS v').get() as { v: string };
    status = { ready: true, version: row.v, error: null };
  } catch (error) {
    status = { ready: false, version: null, error: error instanceof Error ? error.message : String(error) };
  }
  try {
    sqlite.enableLoadExtension(false);
  } catch {
    // The connection was not opened with allowExtension.
  }
  statuses.set(sqlite, status);
  return status;
}

export function vecStatus(db: AccDatabase): VecStatus {
  return statuses.get(db.$sqlite) ?? { ready: false, version: null, error: 'sqlite-vec was not loaded for this connection' };
}

export function vecReady(db: AccDatabase): boolean {
  return vecStatus(db).ready;
}

export const toBlob = (vector: Float32Array): Uint8Array => new Uint8Array(vector.buffer, vector.byteOffset, vector.byteLength);

export const fromBlob = (blob: Uint8Array): Float32Array => {
  const copy = new Uint8Array(blob.byteLength);
  copy.set(blob);
  return new Float32Array(copy.buffer);
};

export const textHash = (text: string): string => createHash('sha1').update(text).digest('hex').slice(0, 16);

function rowidOf(db: AccDatabase, id: string): number | null {
  const row = db.$sqlite.prepare('SELECT rowid AS rid FROM memories WHERE id = ?').get(id) as { rid: number } | undefined;
  return row?.rid ?? null;
}

/** Store the vector of a memory. Replaces an older one. */
export function putVector(db: AccDatabase, memoryId: string, vector: Float32Array, model: string = VECTOR_MODEL, now: number = Date.now()): void {
  if (!vecReady(db) || vector.length !== VECTOR_DIM) return;
  const sqlite = db.$sqlite;
  const rid = rowidOf(db, memoryId);
  if (rid === null) return;
  const row = sqlite.prepare('SELECT text_norm FROM memories WHERE id = ?').get(memoryId) as { text_norm: string };
  sqlite.prepare('DELETE FROM memory_vec WHERE rowid = ?').run(BigInt(rid));
  sqlite.prepare('INSERT INTO memory_vec (rowid, embedding) VALUES (?, ?)').run(BigInt(rid), toBlob(vector));
  sqlite
    .prepare(
      `INSERT INTO memory_embeddings (memory_id, model, text_norm, embedded_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (memory_id) DO UPDATE SET model = excluded.model, text_norm = excluded.text_norm, embedded_at = excluded.embedded_at`
    )
    .run(memoryId, model, row.text_norm, new Date(now).toISOString());
}

/** Drop the vector of a memory (the memory is deleted). Safe when the extension is missing: the stale row is cleaned up later. */
export function dropVector(db: AccDatabase, memoryId: string, rid: number | null): void {
  const sqlite = db.$sqlite;
  sqlite.prepare('DELETE FROM memory_embeddings WHERE memory_id = ?').run(memoryId);
  if (rid !== null && vecReady(db)) sqlite.prepare('DELETE FROM memory_vec WHERE rowid = ?').run(BigInt(rid));
}

export interface VectorHit {
  memoryId: string;
  /** Cosine similarity, -1 to 1 (1 minus the cosine distance). */
  cosine: number;
}

/**
 * The `k` nearest embedded memories. Only vectors that still match the text and the model count: an edited memory is not
 * found by its old vector until the background pass embeds it again.
 */
export function nearestMemories(db: AccDatabase, vector: Float32Array, k: number, model: string = VECTOR_MODEL): VectorHit[] {
  if (!vecReady(db) || vector.length !== VECTOR_DIM) return [];
  const rows = db.$sqlite
    .prepare(
      `SELECT m.id AS id, v.distance AS distance FROM (SELECT rowid, distance FROM memory_vec WHERE embedding MATCH ? AND k = ?) v
         JOIN memories m ON m.rowid = v.rowid
         JOIN memory_embeddings e ON e.memory_id = m.id AND e.model = ? AND e.text_norm = m.text_norm
        ORDER BY v.distance`
    )
    .all(toBlob(vector), k, model) as { id: string; distance: number }[];
  return rows.map((row) => ({ memoryId: row.id, cosine: 1 - row.distance }));
}

/** The stored vector of a memory, when it is embedded and current. */
export function vectorOf(db: AccDatabase, memoryId: string, model: string = VECTOR_MODEL): Float32Array | null {
  if (!vecReady(db)) return null;
  const row = db.$sqlite
    .prepare(
      `SELECT v.embedding AS embedding FROM memories m JOIN memory_embeddings e ON e.memory_id = m.id AND e.model = ? AND e.text_norm = m.text_norm
         JOIN memory_vec v ON v.rowid = m.rowid WHERE m.id = ?`
    )
    .get(model, memoryId) as { embedding: Uint8Array } | undefined;
  return row ? fromBlob(row.embedding) : null;
}

/** Remove vectors whose memory is gone and tracking rows without a vector. Returns how many rows went. */
export function pruneVectors(db: AccDatabase): number {
  const sqlite = db.$sqlite;
  let removed = Number(sqlite.prepare('DELETE FROM memory_embeddings WHERE memory_id NOT IN (SELECT id FROM memories)').run().changes);
  if (vecReady(db)) {
    removed += Number(
      sqlite.prepare('DELETE FROM memory_vec WHERE rowid NOT IN (SELECT m.rowid FROM memories m JOIN memory_embeddings e ON e.memory_id = m.id)').run().changes
    );
  }
  return removed;
}
