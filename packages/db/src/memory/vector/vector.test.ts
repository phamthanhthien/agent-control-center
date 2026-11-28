import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase, type AccDatabase } from '../../index.js';
import {
  VECTOR_DIM,
  VECTOR_MODEL,
  addMemory,
  countPendingEmbeddings,
  deleteMemory,
  editMemory,
  embedPending,
  listOpenConflicts,
  memoryDoctor,
  modelDirectory,
  modelPresent,
  nearestMemories,
  queryEmbedding,
  rankMemories,
  rankMemoriesHybrid,
  relatedMemories,
  rescanFresh,
  scanNewMemory,
  scoreMemory,
  searchMemories,
  searchMemoriesHybrid,
  setMemorySetting,
  vecReady,
  vectorStatus,
  vectorsEnabled,
  vectorOf,
  getMemory,
  type Embedder,
} from '../index.js';

/*
 * A stand-in for the e5 model: a text is mapped to the axis of the concept it mentions, plus a little hashed noise, so two
 * texts about one concept are close (about 0.93) whatever language they are in, and unrelated ones are near 0. The real model is
 * exercised by the smoke run in .agents/tasks/acc-memory-m5/report.md.
 */
const CONCEPTS: string[][] = [
  ['hydration', 'ssr', 'mismatch', 'lệch'],
  ['migration', 'schema', 'migrate', 'nâng cấp'],
  ['commit', 'conventional'],
  ['drift', 'khoá', 'khoa', 'locked'],
];

function noise(text: string): Float32Array {
  const out = new Float32Array(VECTOR_DIM);
  let seed = 2166136261;
  for (const ch of text) seed = Math.imul(seed ^ ch.charCodeAt(0), 16777619) >>> 0;
  for (let i = 0; i < VECTOR_DIM; i += 1) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    out[i] = seed / 2 ** 32 - 0.5;
  }
  return out;
}

function vectorFor(text: string): Float32Array {
  const lower = text.toLowerCase();
  const vector = new Float32Array(VECTOR_DIM);
  const hash = noise(text);
  const concept = CONCEPTS.findIndex((words) => words.some((word) => lower.includes(word)));
  for (let i = 0; i < VECTOR_DIM; i += 1) vector[i] = 0.3 * (hash[i] ?? 0) * 0.1;
  if (concept >= 0) vector[concept] = 0.95;
  else for (let i = 0; i < VECTOR_DIM; i += 1) vector[i] = hash[i] ?? 0;
  const length = Math.hypot(...vector);
  return vector.map((value) => value / length);
}

const mock: Embedder & { calls: number } = {
  model: VECTOR_MODEL,
  calls: 0,
  async embed(texts) {
    mock.calls += texts.length;
    return texts.map(vectorFor);
  },
};

let dir: string;
let db: AccDatabase;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'acc-vec-'));
  db = openDatabase(path.join(dir, 'acc.db'));
  mock.calls = 0;
});

afterEach(() => {
  closeDatabase(db);
  rmSync(dir, { recursive: true, force: true });
});

const add = (text: string, extra: Partial<Parameters<typeof addMemory>[1]> = {}) =>
  addMemory(db, { text, type: 'fact', scope: 'global', method: 'user', ...extra }).memory;

describe('vector store', () => {
  it('loads sqlite-vec and creates the vector table', () => {
    expect(vecReady(db)).toBe(true);
    expect(db.$sqlite.prepare("SELECT name FROM sqlite_master WHERE name = 'memory_vec'").get()).toBeTruthy();
  });

  it('embeds waiting memories once and again only after an edit', async () => {
    const a = add('SSR hydration mismatch in Next.js');
    add('Use Conventional Commits');
    expect(countPendingEmbeddings(db)).toBe(2);
    const first = await embedPending(db, mock);
    expect(first.embedded).toBe(2);
    expect(first.fresh).toHaveLength(2);
    expect(countPendingEmbeddings(db)).toBe(0);
    expect((await embedPending(db, mock)).embedded).toBe(0);
    expect(mock.calls).toBe(2);

    editMemory(db, a.id, { text: 'Run acc db migrate after a schema change' });
    expect(countPendingEmbeddings(db)).toBe(1);
    // The old vector must not answer for the new text.
    expect(vectorOf(db, a.id)).toBeNull();
    const second = await embedPending(db, mock);
    expect(second.embedded).toBe(1);
    expect(second.fresh).toHaveLength(0);
    expect(vectorOf(db, a.id)).not.toBeNull();
  });

  it('removes the vector when a memory is deleted', async () => {
    const a = add('SSR hydration mismatch in Next.js');
    await embedPending(db, mock);
    const count = () => Number((db.$sqlite.prepare('SELECT COUNT(*) AS n FROM memory_vec').get() as { n: number }).n);
    expect(count()).toBe(1);
    deleteMemory(db, a.id);
    expect(count()).toBe(0);
    expect(db.$sqlite.prepare('SELECT COUNT(*) AS n FROM memory_embeddings').get()).toMatchObject({ n: 0 });
  });

  it('finds the nearest memories by cosine', async () => {
    const a = add('SSR hydration mismatch in Next.js');
    add('Use Conventional Commits');
    await embedPending(db, mock);
    const [hit] = nearestMemories(db, vectorFor('lỗi hydration khi render'), 3);
    expect(hit?.memoryId).toBe(a.id);
    expect(hit!.cosine).toBeGreaterThan(0.9);
  });
});

describe('hybrid ranking', () => {
  it('finds a memory that shares no word with the query', async () => {
    const target = add('SSR mismatch between server and client HTML');
    add('Use Conventional Commits with a sentence-case subject');
    await embedPending(db, mock);
    const query = 'lỗi hydration khi vào trang';
    expect(searchMemories(db, { query })).toHaveLength(0);
    const hits = await searchMemoriesHybrid(db, { query }, { accHome: dir, embedder: mock });
    expect(hits.map((hit) => hit.memory.id)).toEqual([target.id]);
    expect(hits[0]!.cosine).toBeGreaterThan(0.9);
  });

  it('keeps BM25 scores when there is no query vector', async () => {
    add('Run acc db migrate after a schema change');
    add('Dashboard binds to 127.0.0.1 only');
    await embedPending(db, mock);
    const plain = rankMemories(db, { query: 'acc db migrate' });
    const same = await rankMemoriesHybrid(db, { query: 'acc db migrate' }, { accHome: dir });
    expect(same).toEqual(plain);
    const memory = getMemory(db, plain[0]!.memory.id)!;
    const parts = { search: 0.5, sameRepo: false, entity: 0, now: Date.now() };
    expect(scoreMemory(memory, { ...parts, vector: 0 })).toBe(scoreMemory(memory, parts));
    expect(scoreMemory(memory, { ...parts, vector: 1 })).toBeGreaterThan(scoreMemory(memory, parts));
  });

  it('lifts a memory that matches by words and by meaning above one that matches by words only', async () => {
    const both = add('Hydration mismatch comes from SSR output');
    const wordsOnly = add('Hydration of the cache is a different thing: warm it at start');
    await embedPending(db, mock);
    const hits = await rankMemoriesHybrid(db, { query: 'hydration ssr mismatch error' }, { accHome: dir, embedder: mock });
    expect(hits[0]!.memory.id).toBe(both.id);
    expect(hits.some((hit) => hit.memory.id === wordsOnly.id)).toBe(true);
  });

  it('falls back to words when the switch is off, the model is missing or a vector is stale', async () => {
    const target = add('SSR mismatch between server and client HTML');
    await embedPending(db, mock);
    const query = 'lỗi hydration';
    expect(await queryEmbedding(db, query, { accHome: dir, embedder: mock })).not.toBeNull();

    // No model on disk and no embedder given: never downloads, never throws.
    expect(modelPresent(dir)).toBe(false);
    expect(await queryEmbedding(db, query, { accHome: dir })).toBeNull();

    setMemorySetting(db, '*', 'vectors', 'off');
    expect(vectorsEnabled(db)).toBe(false);
    expect(await queryEmbedding(db, query, { accHome: dir, embedder: mock })).toBeNull();
    expect(await searchMemoriesHybrid(db, { query }, { accHome: dir, embedder: mock })).toEqual([]);
    setMemorySetting(db, '*', 'vectors', 'on');

    // An edited memory is found by its new words only, until it is embedded again.
    editMemory(db, target.id, { text: 'Use Conventional Commits' });
    expect(await searchMemoriesHybrid(db, { query }, { accHome: dir, embedder: mock })).toEqual([]);
  });

  it('survives an embedder that throws', async () => {
    add('SSR mismatch between server and client HTML');
    await embedPending(db, mock);
    const broken: Embedder = {
      model: VECTOR_MODEL,
      async embed() {
        throw new Error('onnx failed');
      },
    };
    expect(await queryEmbedding(db, 'hydration', { accHome: dir, embedder: broken })).toBeNull();
  });
});

describe('status', () => {
  it('reports why hybrid search is not active, then that it is', async () => {
    add('SSR mismatch between server and client HTML');
    let status = vectorStatus(db, dir);
    expect(status).toMatchObject({ enabled: true, extension: true, modelPresent: false, vectors: 0, pending: 1, active: false });
    expect(status.reason).toMatch(/model/);

    const folder = path.join(modelDirectory(dir), 'onnx');
    mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(folder, 'model_quantized.onnx'), 'x'.repeat(1000));
    await embedPending(db, mock);
    status = vectorStatus(db, dir);
    expect(status).toMatchObject({ modelPresent: true, vectors: 1, pending: 0, active: true, reason: null });
    expect(status.modelBytes).toBe(1000);
    expect(memoryDoctor(db, { accHome: dir }).vectors?.active).toBe(true);
    expect(memoryDoctor(db).vectors).toBeUndefined();

    setMemorySetting(db, '*', 'vectors', 'off');
    expect(vectorStatus(db, dir)).toMatchObject({ enabled: false, active: false });
  });
});

describe('duplicates and conflicts by meaning', () => {
  it('relates two memories that share no word, and sends them to review once embedded', async () => {
    const english = add('SSR hydration mismatch is caused by nested buttons', { type: 'fix' });
    await embedPending(db, mock);
    const viet = add('Trang render lệch với server vì thẻ lồng nhau', { type: 'fix' });
    // Before its vector exists the new memory has no word in common with the old one.
    expect(relatedMemories(db, viet).map((item) => item.memory.id)).not.toContain(english.id);

    const result = await embedPending(db, mock);
    expect(result.fresh.map((item) => item.id)).toEqual([viet.id]);
    const related = relatedMemories(db, getMemory(db, viet.id)!);
    expect(related.find((item) => item.memory.id === english.id)?.cosine).toBeGreaterThan(0.9);
    expect(scanNewMemory(db, viet.id).ambiguous.map((pair) => pair.oldId)).toEqual([english.id]);

    const rescan = rescanFresh(db, result.fresh);
    expect(rescan).toMatchObject({ scanned: 1, review: 1 });
    expect(listOpenConflicts(db)).toHaveLength(1);
    // A second pass finds the pair known.
    expect(rescanFresh(db, result.fresh).review).toBe(0);
  });

  it('leaves old memories alone: a backfill does not flood the review queue', async () => {
    add('SSR hydration mismatch is caused by nested buttons', { type: 'fix', now: Date.now() - 30 * 86_400_000 });
    add('Trang render lệch với server vì thẻ lồng nhau', { type: 'fix', now: Date.now() - 30 * 86_400_000 });
    const result = await embedPending(db, mock);
    expect(rescanFresh(db, result.fresh)).toMatchObject({ scanned: 0, review: 0 });
    expect(listOpenConflicts(db)).toHaveLength(0);
  });
});

/** One real run with the local model. Needs the model under ~/.acc/models: `ACC_REAL_EMBED=1 pnpm vitest run packages/db/src/memory/vector`. */
describe.runIf(process.env.ACC_REAL_EMBED === '1')('real model (smoke)', () => {
  it('ranks the right memory first for a Vietnamese question about an English-and-Vietnamese note', async () => {
    const home = path.join(process.env.HOME ?? '', '.acc');
    const { localEmbedder } = await import('./embedder.js');
    const embedder = await localEmbedder({ accHome: home });
    const migrate = add('Chạy acc db migrate để cập nhật schema sqlite');
    add('Use Conventional Commits with a sentence-case subject');
    add('Dashboard binds to 127.0.0.1 only');
    await embedPending(db, embedder);
    const hits = await searchMemoriesHybrid(db, { query: 'nâng cấp database' }, { accHome: home, embedder });
    expect(hits[0]?.memory.id).toBe(migrate.id);
  }, 120_000);
});
