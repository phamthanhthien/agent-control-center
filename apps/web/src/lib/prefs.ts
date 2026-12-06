'use client';

import { useSyncExternalStore } from 'react';
import { LOCALE_COOKIE, type Locale } from '@/lib/i18n/locale';

/** Preferences from shell.js (the theme is next-themes' `acc-theme`, see ThemeProvider): acc-lang (en|vi), acc-density (default|compact), acc-redact (0|1), acc-telemetry (0|1), plus acc-tl-follow and acc-tl-auto (0|1) for the session timeline. */
export type Prefs = {
  locale: Locale;
  redact: boolean;
  density: string;
  telemetry: boolean;
  /** Session timeline viewer: keep the panel pinned to the newest event, and scroll to new events once. */
  tlFollow: boolean;
  tlAuto: boolean;
};

export const PREF_DEFAULTS: Prefs = {
  locale: 'en',
  redact: false,
  density: 'default',
  telemetry: true,
  tlFollow: true,
  tlAuto: false,
};

const listeners = new Set<() => void>();
let snapshot: Prefs = PREF_DEFAULTS;

function emit() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}

function readPrefs(): Prefs {
  try {
    return {
      locale: localStorage.getItem('acc-lang') === 'vi' ? 'vi' : 'en',
      redact: localStorage.getItem('acc-redact') === '1',
      density: localStorage.getItem('acc-density') ?? PREF_DEFAULTS.density,
      telemetry: (localStorage.getItem('acc-telemetry') ?? '1') === '1',
      tlFollow: (localStorage.getItem('acc-tl-follow') ?? '1') === '1',
      tlAuto: localStorage.getItem('acc-tl-auto') === '1',
    };
  } catch {
    return PREF_DEFAULTS;
  }
}

function same(a: Prefs, b: Prefs) {
  return (
    a.locale === b.locale &&
    a.redact === b.redact &&
    a.density === b.density &&
    a.telemetry === b.telemetry &&
    a.tlFollow === b.tlFollow &&
    a.tlAuto === b.tlAuto
  );
}

function getSnapshot(): Prefs {
  const next = readPrefs();
  if (same(snapshot, next)) return snapshot;
  snapshot = next;
  return snapshot;
}

function getServerSnapshot(): Prefs {
  return PREF_DEFAULTS;
}

function applyToDocument(prefs: Prefs) {
  const root = document.documentElement;
  root.dataset.density = prefs.density;
  root.lang = prefs.locale;
  root.classList.toggle('redact', prefs.redact);
}

export function usePrefs() {
  const prefs = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  function setPrefs(patch: Partial<Prefs>) {
    const next = { ...readPrefs(), ...patch };
    localStorage.setItem('acc-lang', next.locale);
    // The server reads this cookie (the docs render per language); localStorage alone never reaches it.
    document.cookie = `${LOCALE_COOKIE}=${next.locale}; path=/; max-age=31536000; samesite=lax`;
    localStorage.setItem('acc-redact', next.redact ? '1' : '0');
    localStorage.setItem('acc-density', next.density);
    localStorage.setItem('acc-telemetry', next.telemetry ? '1' : '0');
    localStorage.setItem('acc-tl-follow', next.tlFollow ? '1' : '0');
    localStorage.setItem('acc-tl-auto', next.tlAuto ? '1' : '0');
    applyToDocument(next);
    snapshot = next;
    emit();
  }

  return [prefs, setPrefs] as const;
}

export function useLocale() {
  const [prefs] = usePrefs();
  return prefs.locale;
}
