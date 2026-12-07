'use client';

import { useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { flushSync } from 'react-dom';
import { usePrefs } from '@/lib/prefs';
import type { Locale } from './locale';

/*
 * The language lives in localStorage (client text) and in the `acc-lang` cookie (server text). After a switch the
 * server tree has to be fetched again; these helpers tell when that new tree has been committed.
 */
let rendered: Locale | null = null;
const waiters = new Set<() => void>();

/** Called by <ServerLocale> after each commit of the root layout with the language the server rendered in. */
function report(locale: Locale) {
  rendered = locale;
  for (const wake of waiters) wake();
}

/** Resolves when the server tree has rendered in `locale`, or after `timeoutMs` so a slow refresh never hangs the UI. */
function serverRendered(locale: Locale, timeoutMs = 1500): Promise<void> {
  if (rendered === locale) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      if (rendered !== locale) return;
      finish();
    };
    const timer = setTimeout(() => finish(), timeoutMs);
    function finish() {
      clearTimeout(timer);
      waiters.delete(done);
      resolve();
    }
    waiters.add(done);
  });
}

/** Switches the language: client text at once, then server text through a router refresh. Resolves when both are on screen. */
export function useSwitchLocale() {
  const router = useRouter();
  const [, setPrefs] = usePrefs();
  return async (next: Locale): Promise<void> => {
    const settled = serverRendered(next);
    flushSync(() => setPrefs({ locale: next }));
    router.refresh();
    await settled;
  };
}

/**
 * Rendered in the root layout with the language the server used. It reports each render, and on first mount it heals
 * a missing or stale cookie (localStorage says one language, the server rendered the other) with one refresh.
 */
export function ServerLocale({ locale }: { locale: Locale }) {
  const router = useRouter();
  const [, setPrefs] = usePrefs();
  const first = useRef(true);
  useEffect(() => {
    report(locale);
    if (!first.current) return;
    first.current = false;
    let stored: Locale | null = null;
    try {
      const value = localStorage.getItem('acc-lang');
      stored = value === 'vi' || value === 'en' ? value : null;
    } catch {
      stored = null;
    }
    if (stored && stored !== locale) {
      setPrefs({ locale: stored });
      router.refresh();
    }
    // Only the first mount heals; later differences are a switch in progress.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locale]);
  return null;
}
