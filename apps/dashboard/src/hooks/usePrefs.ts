import { useSyncExternalStore } from 'react';

/*
 * Display preferences in localStorage, with the same keys as apps/web (acc-lang, acc-redact, acc-density), so a
 * choice made in one dashboard carries over to the other. index.html applies them before the first paint.
 */

export type Locale = 'en' | 'vi';
export const LOCALES: readonly Locale[] = ['en', 'vi'];

export interface Prefs {
  locale: Locale;
  redact: boolean;
  density: string;
}

const DEFAULTS: Prefs = { locale: 'en', redact: false, density: 'default' };
const listeners = new Set<() => void>();
let snapshot: Prefs = DEFAULTS;

function read(): Prefs {
  try {
    return {
      locale: localStorage.getItem('acc-lang') === 'vi' ? 'vi' : 'en',
      redact: localStorage.getItem('acc-redact') === '1',
      density: localStorage.getItem('acc-density') ?? 'default',
    };
  } catch {
    return DEFAULTS;
  }
}

function getSnapshot(): Prefs {
  const next = read();
  if (next.locale !== snapshot.locale || next.redact !== snapshot.redact || next.density !== snapshot.density) snapshot = next;
  return snapshot;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}

export function setPrefs(patch: Partial<Prefs>) {
  const next = { ...read(), ...patch };
  try {
    localStorage.setItem('acc-lang', next.locale);
    localStorage.setItem('acc-redact', next.redact ? '1' : '0');
    localStorage.setItem('acc-density', next.density);
    // apps/web renders some text on the server from this cookie; keep it in step.
    document.cookie = `acc-lang=${next.locale}; path=/; max-age=31536000; samesite=lax`;
  } catch {
    // Private mode: the choice lasts until reload.
  }
  const root = document.documentElement;
  root.lang = next.locale;
  root.dataset.lang = next.locale;
  root.dataset.density = next.density;
  root.classList.toggle('redact', next.redact);
  snapshot = next;
  for (const listener of listeners) listener();
}

export function usePrefs(): Prefs {
  return useSyncExternalStore(subscribe, getSnapshot, () => DEFAULTS);
}

export function useLocale(): Locale {
  return usePrefs().locale;
}
