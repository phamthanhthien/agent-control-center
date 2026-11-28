import type { AccDatabase } from '../../client.js';
import { rankMemories, type MemoryHit, type RankOptions } from '../rank.js';
import { scanByMeaning, settlePair } from '../extract/conflicts.js';
import { vectorsEnabled } from '../settings.js';
import { localEmbedder, modelPresent, type Embedder } from './embedder.js';
import { vecReady } from './vec.js';

export interface HybridOptions {
  accHome: string;
  /** Use this embedder instead of the local model (tests). */
  embedder?: Embedder;
}

/**
 * The embedding of a query, or `null` when hybrid search is not available (switch off, no extension, no model on disk, no
 * vector yet, or the model failed to load). Never downloads, never throws: the caller then ranks by BM25 alone.
 */
export async function queryEmbedding(db: AccDatabase, text: string, options: HybridOptions): Promise<Float32Array | null> {
  try {
    if (!text.trim() || !vectorsEnabled(db) || !vecReady(db)) return null;
    const anyVector = db.$sqlite.prepare('SELECT 1 AS hit FROM memory_embeddings LIMIT 1').get();
    if (!anyVector) return null;
    const embedder = options.embedder ?? (modelPresent(options.accHome) ? await localEmbedder({ accHome: options.accHome, download: false }) : null);
    if (!embedder) return null;
    const [vector] = await embedder.embed([text.slice(0, 1500)], 'query');
    return vector ?? null;
  } catch {
    return null;
  }
}

/** `rankMemories` with the query embedded first. Same result as BM25 ranking whenever vectors are unavailable. */
export async function rankMemoriesHybrid(db: AccDatabase, options: RankOptions, hybrid: HybridOptions): Promise<MemoryHit[]> {
  const queryVector = options.query ? await queryEmbedding(db, options.query, hybrid) : null;
  return rankMemories(db, { ...options, queryVector });
}

const RESCAN_WINDOW_MS = 48 * 3_600_000;

/**
 * Compare memories that just got their first vector with their neighbours by meaning (pairs the words missed). Only memories created in the last two
 * days are looked at, so a backfill of old memories does not flood the review queue. Pairs nobody can judge here go to the
 * review queue, like the ones `addMemoryChecked` finds.
 */
export function rescanFresh(db: AccDatabase, fresh: { id: string; createdAt: string }[], now: number = Date.now()): { scanned: number; review: number } {
  const total = { scanned: 0, review: 0 };
  for (const item of fresh) {
    if (now - Date.parse(item.createdAt) > RESCAN_WINDOW_MS) continue;
    const pairs = scanByMeaning(db, item.id);
    for (const pair of pairs) settlePair(db, pair, null, now);
    total.scanned += 1;
    total.review += pairs.length;
  }
  return total;
}
