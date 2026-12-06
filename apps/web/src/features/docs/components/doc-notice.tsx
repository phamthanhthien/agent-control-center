'use client';

import { pick } from '@/lib/i18n/use-i18n';
import { useLocale } from '@/lib/prefs';
import { DOCS_DICT } from '@/features/docs/dict';

/** Shown above a page that has no file in the language the dashboard is in. */
export function DocNotice() {
  const locale = useLocale();
  return (
    <p role="note" className="mb-4 rounded-md border bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
      {pick(DOCS_DICT.not_translated, locale)}
    </p>
  );
}
