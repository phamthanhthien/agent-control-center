'use client';

import { useSyncExternalStore } from 'react';

function subscribe(onChange: () => void) {
  if (typeof MutationObserver === 'undefined') return () => {};
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme'] });
  return () => observer.disconnect();
}

const snapshot = () => `${document.documentElement.classList.contains('dark') ? 'dark' : 'light'}`;

/**
 * 'light' or 'dark', following the class next-themes puts on <html>. The server and the first client render both
 * return 'light', so hydration matches. Use it as a React `key` on a component that copies computed colours once
 * (the animate-ui toggle-group surfaces do) so it re-reads them when the theme changes while the page is open.
 */
export function useThemeEpoch(): 'light' | 'dark' {
  return useSyncExternalStore(subscribe, snapshot as () => 'light' | 'dark', () => 'light');
}
