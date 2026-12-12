import { AppLink } from '@/components/common/AppLink';
import { pick } from '@/hooks/useT';
import { useLocale } from '@/hooks/usePrefs';
import { DOCS_DICT } from '@/features/docs/lib/docs-dict';
import { safeDocsHref } from '@/features/docs/lib/doc-href';

export type PagerLink = { href: string; title: string };

export function DocPager({ prev, next }: { prev: PagerLink | null; next: PagerLink | null }) {
  const locale = useLocale();
  const card =
    'flex flex-col gap-0.5 rounded-lg border px-4 py-3 text-sm hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none';
  return (
    <div className="mt-10 grid grid-cols-2 gap-3 border-t pt-6">
      {prev ? (
        <AppLink href={safeDocsHref(prev.href)} className={card}>
          <span className="text-xs text-muted-foreground">{pick(DOCS_DICT.prev, locale)}</span>
          <span className="font-medium">{prev.title}</span>
        </AppLink>
      ) : (
        <span />
      )}
      {next ? (
        <AppLink href={safeDocsHref(next.href)} className={`${card} text-right`}>
          <span className="text-xs text-muted-foreground">{pick(DOCS_DICT.next, locale)}</span>
          <span className="font-medium">{next.title}</span>
        </AppLink>
      ) : null}
    </div>
  );
}
