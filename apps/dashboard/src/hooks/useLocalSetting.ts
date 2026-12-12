import { useCallback, useSyncExternalStore } from 'react';

/*
 * A string kept in localStorage under the same keys apps/web uses (acc.draft.<session>, acc.agent.pick.<session>...), so a draft
 * or a pick carries over between the two dashboards and survives a reload. Every hook with the same key sees a change at once.
 */

const listeners = new Set<() => void>();

function read(key: string, fallback: string): string {
  try {
    return localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}

export function writeLocalSetting(key: string, value: string, fallback = '') {
  try {
    if (value === fallback) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Private mode: the value lasts until reload.
  }
  for (const listener of listeners) listener();
}

export function useLocalSetting(key: string, fallback: string): [string, (value: string) => void] {
  const value = useSyncExternalStore(
    subscribe,
    () => read(key, fallback),
    () => fallback
  );
  const save = useCallback((next: string) => writeLocalSetting(key, next, fallback), [key, fallback]);
  return [value, save];
}
