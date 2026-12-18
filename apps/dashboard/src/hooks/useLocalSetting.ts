import { useCallback, useSyncExternalStore } from 'react';

/*
 * Small browser settings kept in localStorage, read through useSyncExternalStore so a change shows in every component
 * that reads the same key. The Agents page uses the keys apps/web uses (acc.draft.<session>, acc.agent.pick.<session>...),
 * so a draft or a pick carries over between the two dashboards and survives a reload.
 */

const listeners = new Set<() => void>();
/** Values set during this visit, for the case where storage is blocked. */
const visit = new Map<string, string>();

function read(key: string, fallback: string): string {
  try {
    return localStorage.getItem(key) ?? visit.get(key) ?? fallback;
  } catch {
    return visit.get(key) ?? fallback;
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}

/** Saves `value` under `key`; a value equal to `fallback` removes the key. Without storage it lasts for the visit. */
export function writeLocalSetting(key: string, value: string, fallback = ''): void {
  if (value === fallback) visit.delete(key);
  else visit.set(key, value);
  try {
    if (value === fallback) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Not saved; the memory copy keeps it for this visit.
  }
  for (const listener of listeners) listener();
}

/** A string setting kept under `key`. */
export function useLocalSetting(key: string, fallback: string): [string, (next: string) => void] {
  const value = useSyncExternalStore(
    subscribe,
    () => read(key, fallback),
    () => fallback
  );
  const save = useCallback((next: string) => writeLocalSetting(key, next, fallback), [key, fallback]);
  return [value, save];
}

/** Whether a media query matches now, and again when it changes (the Agents page stacks its panels below `lg`). */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (listener) => {
      const list = window.matchMedia(query);
      list.addEventListener('change', listener);
      return () => list.removeEventListener('change', listener);
    },
    () => window.matchMedia(query).matches,
    () => false
  );
}
