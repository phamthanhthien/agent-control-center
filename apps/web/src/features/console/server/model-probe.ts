import 'server-only';
import { discoverAgentModels } from '@acc/acp';

/** How long a probe answer is kept. The refresh button skips it. */
export const MODELS_TTL_MS = 24 * 60 * 60 * 1000;

export interface ModelsAnswer {
  /** Model ids the agent offered, in its own order. Empty when it offers no choice or the probe failed. */
  models: string[];
  /** When the answer was read (ms since epoch). 0 when the probe failed. */
  at: number;
  /** The probe failed or timed out. The form then falls back to the models seen in past sessions. */
  failed: boolean;
}

export interface ModelCache {
  get(agent: string, options?: { refresh?: boolean }): Promise<ModelsAnswer>;
}

/**
 * Models per agent, probed on demand and kept for `ttlMs`. Calls for the same agent that overlap share one probe, so opening
 * the form in two tabs starts one process. A failure is not kept: the next open tries again.
 */
export function createModelCache(options: { probe?: (agent: string) => Promise<string[]>; now?: () => number; ttlMs?: number } = {}): ModelCache {
  // Codex answers from its own models cache (~/.codex/models_cache.json) before ACC starts its adapter.
  const probe = options.probe ?? ((agent: string) => discoverAgentModels(agent));
  const now = options.now ?? Date.now;
  const ttlMs = options.ttlMs ?? MODELS_TTL_MS;
  const kept = new Map<string, ModelsAnswer>();
  const running = new Map<string, Promise<ModelsAnswer>>();
  return {
    get(agent, { refresh = false } = {}) {
      const hit = kept.get(agent);
      if (hit && !refresh && now() - hit.at < ttlMs) return Promise.resolve(hit);
      const open = running.get(agent);
      if (open) return open;
      const run = probe(agent)
        .then((models): ModelsAnswer => {
          const answer = { models: [...new Set(models)], at: now(), failed: false };
          kept.set(agent, answer);
          return answer;
        })
        // A failed probe keeps the older answer, when there is one, so the list does not vanish on a refresh.
        .catch((): ModelsAnswer => (hit ? { ...hit } : { models: [], at: 0, failed: true }))
        .finally(() => running.delete(agent));
      running.set(agent, run);
      return run;
    },
  };
}

const KEY = Symbol.for('acc.acp.models');
type Holder = { [KEY]?: ModelCache };

/** One cache per server process, kept across dev hot reloads. */
export function sharedModelCache(): ModelCache {
  const holder = globalThis as unknown as Holder;
  return (holder[KEY] ??= createModelCache());
}
