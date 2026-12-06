import { Suspense } from 'react';
import { DetailFallback } from '@/components/common/page-fallback';
import { DocPageView } from '@/features/docs/components/doc-page';
import { DocsEmpty } from '@/features/docs/components/docs-empty';
import { readDocPages } from '@/features/docs/server/docs';
import { readLocale } from '@/lib/server/locale';

export default function DocsIndexPage() {
  return (
    <Suspense fallback={<DetailFallback />}>
      <DocsIndexData />
    </Suspense>
  );
}

async function DocsIndexData() {
  const locale = await readLocale();
  const pages = readDocPages(locale);
  if (!pages.some((page) => page.slug === 'index')) return <DocsEmpty />;
  return <DocPageView pages={pages} slug="index" locale={locale} />;
}
