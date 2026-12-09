'use client';

import { useCallback, useSyncExternalStore } from 'react';

/* Small browser settings that live in localStorage, read through useSyncExternalStore so the server HTML and the first client
 * render agree (both use the fallback) and the saved value applies right after hydration. */

const listeners = new Set<() => void>();
/** Values set during this visit, for the case where storage is blocked. */
const visit = new Map<string, string>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}

/** A string setting kept under `key`. Without storage (blocked, private mode) it still changes for the visit. */
export function useLocalSetting(key: string, fallback: string): [string, (next: string) => void] {
  const value = useSyncExternalStore(
    subscribe,
    () => {
      try {
        return localStorage.getItem(key) ?? visit.get(key) ?? fallback;
      } catch {
        return visit.get(key) ?? fallback;
      }
    },
    () => fallback
  );
  const set = useCallback(
    (next: string) => {
      visit.set(key, next);
      try {
        localStorage.setItem(key, next);
      } catch {
        // Not saved; the memory copy keeps it for this visit.
      }
      for (const listener of listeners) listener();
    },
    [key]
  );
  return [value, set];
}

/** True while the media query matches. False on the server and for the first client render. */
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
