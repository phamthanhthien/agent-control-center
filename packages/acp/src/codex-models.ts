import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { probeAgentModels, type ProbeOptions } from './models.js';

/**
 * Models offered when Codex has no models cache and its ACP adapter does not list any (it starts through `npm exec`, which can
 * be slower than the probe timeout). The adapter checks a picked model against its own list, so a stale entry is ignored with a
 * log line, never a failed session.
 */
export const CODEX_FALLBACK_MODELS: readonly string[] = ['gpt-5.5', 'gpt-5.4', 'gpt-5.4-mini', 'gpt-5.3-codex', 'gpt-5.2'];

/** `~/.codex/models_cache.json`, or `$CODEX_HOME/models_cache.json` when Codex is pointed at another home. */
export function codexModelsCacheFile(env: NodeJS.ProcessEnv = process.env, home: string = homedir()): string {
  const base = env.CODEX_HOME?.trim() || path.join(home, '.codex');
  return path.join(base, 'models_cache.json');
}

/**
 * The model ids of Codex's own models cache, the list its picker shows: entries with `visibility: "hide"` are left out, and the
 * rest is sorted by `priority`. The codex-acp adapter offers the same ids (`slug`). An empty list when the file is missing or
 * cannot be read.
 */
export function parseCodexModelsCache(text: string): string[] {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return [];
  }
  const models = (data as { models?: unknown } | null)?.models;
  if (!Array.isArray(models)) return [];
  const rows = models
    .map((item, index) => {
      const row = (item ?? {}) as { slug?: unknown; visibility?: unknown; priority?: unknown };
      return {
        slug: typeof row.slug === 'string' ? row.slug.trim() : '',
        hidden: row.visibility === 'hide',
        priority: typeof row.priority === 'number' && Number.isFinite(row.priority) ? row.priority : Number.MAX_SAFE_INTEGER,
        index,
      };
    })
    .filter((row) => row.slug && !row.hidden)
    .sort((a, b) => a.priority - b.priority || a.index - b.index);
  return [...new Set(rows.map((row) => row.slug))];
}

export function readCodexModelsCache(file: string = codexModelsCacheFile()): string[] {
  try {
    return parseCodexModelsCache(readFileSync(file, 'utf8'));
  } catch {
    return [];
  }
}

export interface DiscoverOptions extends ProbeOptions {
  /** Replaces the ACP probe. Tests pass a fake. */
  probe?: (agent: string) => Promise<string[]>;
  /** Replaces the Codex models cache read. Tests pass a fake. */
  codexCache?: () => string[];
}

/**
 * The models an agent offers, for the start form. Codex is read from its models cache first (no process to start); without a
 * cache it is probed over ACP, and the curated list is the last resort. Every other agent is probed over ACP. Rejects only when
 * the probe of a non-Codex agent fails.
 */
export async function discoverAgentModels(agent: string, options: DiscoverOptions = {}): Promise<string[]> {
  const { probe: probeOverride, codexCache, ...probeOptions } = options;
  const probe = probeOverride ?? ((id: string) => probeAgentModels(id, probeOptions));
  if (agent !== 'codex') return probe(agent);
  const cached = (codexCache ?? (() => readCodexModelsCache(codexModelsCacheFile(probeOptions.env ?? process.env))))();
  if (cached.length > 0) return cached;
  const probed = await probe(agent).catch((): string[] => []);
  return probed.length > 0 ? probed : [...CODEX_FALLBACK_MODELS];
}
