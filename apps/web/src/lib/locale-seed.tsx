'use client';

import { SeedContext } from '@/lib/prefs';
import type { Locale } from '@/lib/i18n/locale';

/** Tells the preferences store which language the server rendered in, so hydration starts from it. */
export function LocaleSeed({ locale, children }: { locale: Locale; children: React.ReactNode }) {
  return <SeedContext.Provider value={locale}>{children}</SeedContext.Provider>;
}
