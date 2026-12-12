import { useCallback, useSyncExternalStore } from 'react';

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
  /** Session timeline viewer: keep the panel pinned to the newest event, and scroll to new events once (acc-tl-follow, acc-tl-auto). */
  tlFollow: boolean;
  tlAuto: boolean;
}

const DEFAULTS: Prefs = { locale: 'en', redact: false, density: 'default', tlFollow: true, tlAuto: false };
const listeners = new Set<() => void>();
let snapshot: Prefs = DEFAULTS;

function read(): Prefs {
  try {
    return {
      locale: localStorage.getItem('acc-lang') === 'vi' ? 'vi' : 'en',
      redact: localStorage.getItem('acc-redact') === '1',
      density: localStorage.getItem('acc-density') ?? 'default',
      tlFollow: (localStorage.getItem('acc-tl-follow') ?? '1') === '1',
      tlAuto: localStorage.getItem('acc-tl-auto') === '1',
    };
  } catch {
    return DEFAULTS;
  }
}

function getSnapshot(): Prefs {
  const next = read();
  if (
    next.locale !== snapshot.locale ||
    next.redact !== snapshot.redact ||
    next.density !== snapshot.density ||
    next.tlFollow !== snapshot.tlFollow ||
    next.tlAuto !== snapshot.tlAuto
  )
    snapshot = next;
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
    localStorage.setItem('acc-tl-follow', next.tlFollow ? '1' : '0');
    localStorage.setItem('acc-tl-auto', next.tlAuto ? '1' : '0');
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

/** [prefs, setPrefs], the shape apps/web's usePrefs returns, for the components ported from it. */
export function usePrefsState(): readonly [Prefs, (patch: Partial<Prefs>) => void] {
  return [usePrefs(), setPrefs] as const;
}
/** Switches the language (apps/web useSwitchLocale). All text renders in the browser here, so there is no server tree to wait for. */
export function useSwitchLocale(): (next: Locale) => Promise<void> {
  return useCallback(async (next: Locale) => setPrefs({ locale: next }), []);
}
