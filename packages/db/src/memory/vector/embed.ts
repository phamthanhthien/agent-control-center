import { existsSync, readdirSync, statSync, type Dirent } from 'node:fs';
import type { AccDatabase } from '../../client.js';
import { inTransaction } from '../store.js';
import { vectorsEnabled } from '../settings.js';
import { modelDirectory, modelPresent, type Embedder } from './embedder.js';
import { VECTOR_MODEL, pruneVectors, putVector, vecReady, vecStatus } from './vec.js';

/** Memories that wait for an embedding: never embedded, edited since, or embedded by another model. Forgotten ones are skipped. */
export function pendingEmbeddings(db: AccDatabase, limit = 500, model: string = VECTOR_MODEL): { id: string; text: string; createdAt: string }[] {
  const rows = db.$sqlite
    .prepare(
      `SELECT m.id AS id, m.text AS text, m.created_at AS createdAt FROM memories m LEFT JOIN memory_embeddings e ON e.memory_id = m.id
        WHERE m.status != 'forgotten' AND (e.memory_id IS NULL OR e.model != ? OR e.text_norm != m.text_norm)
        ORDER BY m.updated_at DESC LIMIT ?`
    )
    .all(model, limit) as { id: string; text: string; createdAt: string }[];
  return rows;
}

export function countPendingEmbeddings(db: AccDatabase, model: string = VECTOR_MODEL): number {
  return Number(
    (
      db.$sqlite
        .prepare(
          `SELECT COUNT(*) AS n FROM memories m LEFT JOIN memory_embeddings e ON e.memory_id = m.id
            WHERE m.status != 'forgotten' AND (e.memory_id IS NULL OR e.model != ? OR e.text_norm != m.text_norm)`
        )
        .get(model) as { n: number }
    ).n
  );
}

export interface EmbedResult {
  embedded: number;
  /** Ids embedded for the first time in this run (the caller may compare them with the memories they sit beside). */
  fresh: { id: string; createdAt: string }[];
  ms: number;
}

const BATCH = 16;

/**
 * Embed the memories that wait for it, `limit` at most. Meant for background processes (the tick's detached job, `acc memory
 * embed`, the dashboard after an edit), never for a hook. Returns at once when the extension is not ready.
 */
export async function embedPending(db: AccDatabase, embedder: Embedder, options: { limit?: number; now?: number } = {}): Promise<EmbedResult> {
  const started = performance.now();
  const result: EmbedResult = { embedded: 0, fresh: [], ms: 0 };
  if (!vecReady(db)) return result;
  const hadVector = new Set(
    (db.$sqlite.prepare('SELECT memory_id FROM memory_embeddings WHERE model = ?').all(embedder.model) as { memory_id: string }[]).map((row) => row.memory_id)
  );
  const todo = pendingEmbeddings(db, options.limit ?? 500, embedder.model);
  for (let at = 0; at < todo.length; at += BATCH) {
    const batch = todo.slice(at, at + BATCH);
    const vectors = await embedder.embed(
      batch.map((item) => item.text),
      'passage'
    );
    inTransaction(db, () => {
      batch.forEach((item, index) => {
        const vector = vectors[index];
        if (!vector) return;
        putVector(db, item.id, vector, embedder.model, options.now);
        result.embedded += 1;
        if (!hadVector.has(item.id)) result.fresh.push({ id: item.id, createdAt: item.createdAt });
      });
    });
  }
  pruneVectors(db);
  result.ms = Math.round(performance.now() - started);
  return result;
}

/* ------------------------------------------------------------------ state shown in Settings and `acc memory doctor` */

export function setVectorMeta(db: AccDatabase, key: string, value: string | null, now: number = Date.now()): void {
  db.$sqlite
    .prepare(
      'INSERT INTO memory_vector_meta (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
    )
    .run(key, value, new Date(now).toISOString());
}

export function getVectorMeta(db: AccDatabase, key: string): { value: string | null; updatedAt: string } | null {
  const row = db.$sqlite.prepare('SELECT value, updated_at AS updatedAt FROM memory_vector_meta WHERE key = ?').get(key) as
    { value: string | null; updatedAt: string } | undefined;
  return row ?? null;
}

export interface VectorStatus {
  /** The Settings switch. */
  enabled: boolean;
  model: string;
  modelPresent: boolean;
  /** Size of the model files on disk, in bytes. */
  modelBytes: number;
  /** sqlite-vec loaded on this connection. */
  extension: boolean;
  extensionVersion: string | null;
  extensionError: string | null;
  vectors: number;
  /** Memories that wait for an embedding. */
  pending: number;
  /** Hybrid search is used: switch on, extension loaded, model present, at least one vector. */
  active: boolean;
  /** Why it is not active, in words. */
  reason: string | null;
  lastRunAt: string | null;
  lastError: string | null;
}

function directoryBytes(dir: string): number {
  // The model is small enough that a shallow walk of three levels is all it takes (onnx/, tokenizer files).
  let total = 0;
  const walk = (current: string, depth: number): void => {
    let entries: Dirent[];
    try {
      entries = readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const file = `${current}/${entry.name}`;
      if (entry.isDirectory()) {
        if (depth < 3) walk(file, depth + 1);
      } else {
        try {
          total += statSync(file).size;
        } catch {
          // Gone while counting.
        }
      }
    }
  };
  if (existsSync(dir)) walk(dir, 0);
  return total;
}

export function vectorStatus(db: AccDatabase, accHome: string): VectorStatus {
  const enabled = vectorsEnabled(db);
  const ext = vecStatus(db);
  const present = modelPresent(accHome);
  const vectors = ext.ready
    ? Number((db.$sqlite.prepare('SELECT COUNT(*) AS n FROM memory_embeddings WHERE model = ?').get(VECTOR_MODEL) as { n: number }).n)
    : 0;
  const lastRun = getVectorMeta(db, 'last_run_at');
  const lastError = getVectorMeta(db, 'last_error');
  let reason: string | null = null;
  if (!enabled) reason = 'Vector search is switched off.';
  else if (!ext.ready) reason = `sqlite-vec is not loaded: ${ext.error ?? 'unknown error'}`;
  else if (!present) reason = lastError?.value ? `The model is not on disk (${lastError.value}).` : 'The embedding model is not on disk yet.';
  else if (vectors === 0) reason = 'No memory is embedded yet.';
  return {
    enabled,
    model: VECTOR_MODEL,
    modelPresent: present,
    modelBytes: present ? directoryBytes(modelDirectory(accHome)) : 0,
    extension: ext.ready,
    extensionVersion: ext.version,
    extensionError: ext.error,
    vectors,
    pending: ext.ready ? countPendingEmbeddings(db) : 0,
    active: reason === null,
    reason,
    lastRunAt: lastRun?.value ?? null,
    lastError: lastError?.value ?? null,
  };
}
