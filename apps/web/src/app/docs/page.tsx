import { DocPageView } from '@/features/docs/components/doc-page';
import { DocsEmpty } from '@/features/docs/components/docs-empty';
import { readDocPages } from '@/features/docs/server/docs';

export default function DocsIndexPage() {
  const pages = readDocPages();
  if (!pages.some((page) => page.slug === 'index')) return <DocsEmpty />;
  return <DocPageView pages={pages} slug="index" />;
}
