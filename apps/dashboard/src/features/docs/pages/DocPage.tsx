import { DetailFallback } from '@/components/common/PageFallback';
import { ErrorState } from '@/components/common/ErrorState';
import { useLocale } from '@/hooks/usePrefs';
import { DocPageView } from '../components/DocPageView';
import { DocsEmpty } from '../components/DocsEmpty';
import { useDocPages } from '../hooks/useDocPages';

/** One docs page (apps/web app/docs/page.tsx and [slug]/page.tsx). `slug` is `index` for /docs. */
export function DocPage({ slug }: { slug: string }) {
  const locale = useLocale();
  const { pages, query } = useDocPages();
  if (query.isPending) return <DetailFallback />;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  if (!pages.some((page) => page.slug === slug)) return <DocsEmpty />;
  return <DocPageView pages={pages} slug={slug} locale={locale} />;
}
