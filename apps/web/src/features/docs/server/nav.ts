import 'server-only';
import { ICONS, type IconName } from '@/components/common/icon-paths';
import type { SubGroup } from '@/components/layout/nav';
import type { DocPage } from '@/features/docs/server/docs';

/** The closing list of what the docs do not cover yet, in each language. It is not a feature. */
const CLOSING_HEADINGS = new Set(['Chưa có', 'Not yet available']);

/** Feature sections of a page: its `##` headings except the closing "not yet" list. */
export function featureCount(page: DocPage): number {
  return page.parsed.headings.filter((h) => h.level === 2 && !CLOSING_HEADINGS.has(h.text)).length;
}

/** The `icon` of the front matter when it names a dashboard icon, else a file icon. */
function docIcon(page: DocPage): IconName {
  const name = page.icon;
  if (name && name in ICONS) return name as IconName;
  return page.slug === 'index' ? 'home' : 'file';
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
      icon: docIcon(page),
      label: page.slug === 'index' ? (page.locale === 'en' ? 'Overview' : 'Tổng quan') : page.title,
    };
  });
  return { groups: [{ key: null, items }], counts };
}
