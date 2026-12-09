'use client';

import { I } from '@/lib/i18n/insights';
import { pick } from '@/lib/i18n/use-i18n';
import { useLocale } from '@/lib/prefs';

/** Insights page string with `{x}` placeholders (same shape as `useS` of the Sessions page). */
export function useI() {
  const lang = useLocale();
  return (k: string, vars: Record<string, string | number> = {}) =>
    pick(I[k], lang, k).replace(/\{(\w+)\}/g, (_m, name: string) => String(vars[name] ?? `{${name}}`));
}
