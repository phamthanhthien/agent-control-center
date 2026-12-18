import type { Prepared } from '../install/service.js';

/*
 * In-memory stage between Quick install prepare and confirm. Entries expire after 15 minutes; the store is bounded.
 * Kept in its own module so staging unit tests do not load the install service graph.
 */

const STAGE_TTL_MS = 15 * 60_000;
const STAGE_MAX = 20;

/** Holds what the install preview read, so the confirm installs exactly what the owner saw. */
export function createInstallStaging(now: () => number = Date.now) {
  const store = new Map<string, { at: number; prepared: Prepared }>();
  const sweep = (): void => {
    for (const [token, entry] of store) if (now() - entry.at > STAGE_TTL_MS) store.delete(token);
    while (store.size > STAGE_MAX) {
      const oldest = store.keys().next().value;
      if (oldest === undefined) break;
      store.delete(oldest);
    }
  };
  return {
    put(token: string, prepared: Prepared): void {
      sweep();
      store.set(token, { at: now(), prepared });
    },
    take(token: string): Prepared | null {
      sweep();
      return store.get(token)?.prepared ?? null;
    },
    drop(token: string): void {
      store.delete(token);
    },
  };
}
