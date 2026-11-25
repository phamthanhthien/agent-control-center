'use client';

import { useSyncExternalStore } from 'react';
import type { Locale } from '@/lib/i18n';

export type Prefs = {
  theme: string;
  locale: Locale;
  redact: boolean;
};

export const PREF_DEFAULTS: Prefs = {
  theme: 'system',
  locale: 'en',
  redact: false,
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
      theme: localStorage.getItem('acc-theme') ?? PREF_DEFAULTS.theme,
      locale: localStorage.getItem('acc-lang') === 'vi' ? 'vi' : 'en',
      redact: localStorage.getItem('acc-redact') === '1',
    };
  } catch {
    return PREF_DEFAULTS;
  }
}

function getSnapshot(): Prefs {
  const next = readPrefs();
  if (snapshot.theme === next.theme && snapshot.locale === next.locale && snapshot.redact === next.redact) {
    return snapshot;
  }
  snapshot = next;
  return snapshot;
}

function getServerSnapshot(): Prefs {
  return PREF_DEFAULTS;
}

function applyToDocument(prefs: Prefs) {
  const dark = prefs.theme === 'dark' || (prefs.theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.classList.toggle('dark', dark);
  document.documentElement.lang = prefs.locale;
  document.documentElement.classList.toggle('redact', prefs.redact);
}

export function usePrefs() {
  const prefs = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  function setPrefs(patch: Partial<Prefs>) {
    const next = { ...readPrefs(), ...patch };
    localStorage.setItem('acc-theme', next.theme);
    localStorage.setItem('acc-lang', next.locale);
    localStorage.setItem('acc-redact', next.redact ? '1' : '0');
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
