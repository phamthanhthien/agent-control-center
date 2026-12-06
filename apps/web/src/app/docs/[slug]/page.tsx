import { Suspense } from 'react';
import { notFound } from 'next/navigation';
import { DetailFallback } from '@/components/common/page-fallback';
import { DocPageView } from '@/features/docs/components/doc-page';
import { readDocPages } from '@/features/docs/server/docs';
import { readLocale } from '@/lib/server/locale';

export function generateStaticParams() {
  const slugs = readDocPages()
    .map((page) => page.slug)
    .filter((slug) => slug !== 'index');
  // An empty list is not allowed for a static route; keep one entry that renders notFound.
  return (slugs.length > 0 ? slugs : ['none']).map((slug) => ({ slug }));
}

export default function DocPage({ params }: { params: Promise<{ slug: string }> }) {
  return (
    <Suspense fallback={<DetailFallback />}>
      <DocData params={params} />
    </Suspense>
  );
}

async function DocData({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const locale = await readLocale();
  const pages = readDocPages(locale);
  if (slug === 'index' || !pages.some((page) => page.slug === slug)) notFound();
  return <DocPageView pages={pages} slug={slug} locale={locale} />;
}
