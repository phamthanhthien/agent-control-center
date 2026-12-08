'use client';

import { fillConfirm } from '@/components/common/confirm';
import { pick } from '@/lib/i18n/use-i18n';
import { useLocale } from '@/lib/prefs';
import { INSTALL_DICT, type InstallKey } from '@/features/library/install-dict';

/** `t('qi.title')` or `t('in.remove.title', { key })` in the current language. */
export function useQi() {
  const lang = useLocale();
  return (key: InstallKey, vars: Record<string, string | number | undefined> = {}): string =>
    fillConfirm(
      pick(INSTALL_DICT[key], lang),
      Object.fromEntries(Object.entries(vars).map(([name, value]) => [name, value === undefined ? undefined : String(value)]))
    );
}
