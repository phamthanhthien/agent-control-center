import { pick } from '@/hooks/useT';
import { useLocale } from '@/hooks/usePrefs';
import { DOCS_DICT } from '@/features/docs/lib/docs-dict';

/** Shown above a page that has no file in the language the dashboard is in. */
export function DocNotice() {
  const locale = useLocale();
  return (
    <p role="note" className="mb-4 rounded-md border bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
      {pick(DOCS_DICT.not_translated, locale)}
    </p>
  );
}
