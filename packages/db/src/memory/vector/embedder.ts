import { existsSync } from 'node:fs';
import path from 'node:path';
import { VECTOR_DIM, VECTOR_MODEL } from './vec.js';

/**
 * Turns text into a unit vector. `query` and `passage` pick the e5 prefix (`query: ` / `passage: `): the model was trained with
 * them and ranks worse without.
 */
export interface Embedder {
  readonly model: string;
  embed(texts: string[], kind: 'query' | 'passage'): Promise<Float32Array[]>;
}

export const PREFIX = { query: 'query: ', passage: 'passage: ' } as const;

/** Folder of the model files under the ACC home, in the layout transformers.js uses for its cache. */
export function modelDirectory(accHome: string, model: string = VECTOR_MODEL): string {
  return path.join(accHome, 'models', ...model.split('/'));
}

/** True when the quantized ONNX file of the model is on disk. */
export function modelPresent(accHome: string, model: string = VECTOR_MODEL): boolean {
  return existsSync(path.join(modelDirectory(accHome, model), 'onnx', 'model_quantized.onnx'));
}

export interface LocalEmbedderOptions {
  accHome: string;
  /** Fetch the model when it is missing. Background jobs may; a search never does. */
  download?: boolean;
}

interface Extractor {
  (texts: string[], options: { pooling: 'mean'; normalize: boolean }): Promise<{ data: Float32Array; dims: number[] }>;
}

const loaded = new Map<string, Promise<Embedder>>();
const failed = new Map<string, { at: number; error: Error }>();
const RETRY_AFTER_MS = 60_000;

async function load(options: LocalEmbedderOptions): Promise<Embedder> {
  // Variable specifier: a bundler must not follow it into onnxruntime's native binaries.
  const specifier = ['@huggingface', 'transformers'].join('/');
  const { pipeline, env } = (await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ specifier)) as typeof import('@huggingface/transformers');
  env.cacheDir = path.join(options.accHome, 'models');
  env.allowRemoteModels = options.download === true;
  env.allowLocalModels = true;
  const extractor = (await pipeline('feature-extraction', VECTOR_MODEL, { dtype: 'q8' })) as unknown as Extractor;
  return {
    model: VECTOR_MODEL,
    async embed(texts, kind) {
      if (texts.length === 0) return [];
      const output = await extractor(
        texts.map((text) => PREFIX[kind] + text),
        { pooling: 'mean', normalize: true }
      );
      const dim = output.dims[output.dims.length - 1] ?? VECTOR_DIM;
      if (dim !== VECTOR_DIM) throw new Error(`The embedding model returned ${dim} dimensions, expected ${VECTOR_DIM}.`);
      return texts.map((_, index) => output.data.slice(index * dim, (index + 1) * dim));
    },
  };
}

/**
 * The local multilingual-e5-small embedder, loaded once per process. A failed load is remembered for a minute so a
 * long-lived server does not retry on every search. Throws when the model cannot be loaded.
 */
export function localEmbedder(options: LocalEmbedderOptions): Promise<Embedder> {
  const key = `${options.accHome}|${options.download ? 'dl' : 'local'}`;
  const bad = failed.get(key);
  if (bad && Date.now() - bad.at < RETRY_AFTER_MS) return Promise.reject(bad.error);
  let promise = loaded.get(key);
  if (!promise) {
    promise = load(options).catch((error: unknown) => {
      loaded.delete(key);
      const wrapped = error instanceof Error ? error : new Error(String(error));
      failed.set(key, { at: Date.now(), error: wrapped });
      throw wrapped;
    });
    loaded.set(key, promise);
  }
  return promise;
}

/** Forget cached loads and failures (tests, and `acc memory vectors` after a download). */
export function resetEmbedderCache(): void {
  loaded.clear();
  failed.clear();
}
