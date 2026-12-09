import 'server-only';
import type { Prepared, UpdatePlan } from '@acc/cli';

/**
 * What the preview read, kept in memory between the preview and the confirm, so the confirm installs exactly what the
 * owner saw and does not download it a second time. Entries expire after 15 minutes; the store is bounded.
 */

const TTL_MS = 15 * 60_000;
const MAX = 20;

type Staged = { kind: 'install'; prepared: Prepared } | { kind: 'update'; plan: UpdatePlan };
interface Entry {
  at: number;
  value: Staged;
}

const g = globalThis as unknown as { __accInstallStaging?: Map<string, Entry> };
const store = (g.__accInstallStaging ??= new Map<string, Entry>());

function sweep(now: number): void {
  for (const [token, entry] of store) if (now - entry.at > TTL_MS) store.delete(token);
  while (store.size > MAX) {
    const oldest = store.keys().next().value;
    if (oldest === undefined) break;
    store.delete(oldest);
  }
}

export function stage(token: string, value: Staged, now = Date.now()): void {
  sweep(now);
  store.set(token, { at: now, value });
}

export function takeStaged(token: string, kind: Staged['kind'], now = Date.now()): Staged | null {
  sweep(now);
  const entry = store.get(token);
  return entry && entry.value.kind === kind ? entry.value : null;
}

export function dropStaged(token: string): void {
  store.delete(token);
}
