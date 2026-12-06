import 'server-only';
import type { SubGroup } from '@/components/layout/nav';
import type { DocPage } from '@/features/docs/server/docs';

/** Feature sections of a page: its `##` headings except the closing "Chưa có" list. */
export function featureCount(page: DocPage): number {
  return page.parsed.headings.filter((h) => h.level === 2 && h.text !== 'Chưa có').length;
}

/** Sub-navigation of the docs: one item per file, the index first. Counts are keyed by item slug. */
export function docsNav(pages: DocPage[]): { groups: SubGroup[]; counts: Record<string, number> } {
  const counts: Record<string, number> = {};
  const items = pages.map((page) => {
    const slug = page.slug === 'index' ? '' : page.slug;
    if (page.slug !== 'index') counts[slug] = featureCount(page);
    return {
      slug,
      key: 'nav_docs' as const,
      href: page.slug === 'index' ? '/docs' : `/docs/${page.slug}`,
      icon: page.slug === 'index' ? ('home' as const) : ('file' as const),
      label: page.slug === 'index' ? 'Tổng quan' : page.title,
    };
  });
  return { groups: [{ key: null, items }], counts };
}
