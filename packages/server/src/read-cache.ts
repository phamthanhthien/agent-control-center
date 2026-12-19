import type { ReadCache } from './cache.js';
import type { ReadServices } from './reads.js';

export type { ReadCache } from './cache.js';

/**
 * Reads that must stay live: the change-detection stamp (cheap, and the UI compares it to learn about changes),
 * the doctor-backed health report and the memory export (large, rarely repeated).
 */
const UNCACHED = new Set<keyof ReadServices>(['sessionGraph', 'team', 'sessionsStamp', 'health', 'memoryExport']);

/**
 * Wrap read services so each call is served from the generation cache. The key is the method name plus its
 * JSON arguments. A null result means "unavailable" and is never stored.
 */
export function withReadCache(services: ReadServices, cache: ReadCache): ReadServices {
  const wrapped: Partial<Record<keyof ReadServices, unknown>> = {};
  for (const name of Object.keys(services) as (keyof ReadServices)[]) {
    const read = services[name] as (...args: unknown[]) => Promise<unknown>;
    wrapped[name] = UNCACHED.has(name)
      ? read
      : (...args: unknown[]) =>
          cache.get(
            `${name}:${JSON.stringify(args)}`,
            () => read(...args),
            (value) => value !== null
          );
  }
  return wrapped as unknown as ReadServices;
}
