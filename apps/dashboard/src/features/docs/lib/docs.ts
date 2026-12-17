import type { DocFile } from '@acc/server-client/browser';
import { ICONS, type IconName } from '@/components/common/icon-paths';
import type { SubGroup } from '@/components/layout/nav';
import type { Locale } from '@/lib/i18n/locale';
import { parseDoc, type DocHeading, type ParsedDoc } from './markdown';

/** `locale` is the language of the text; it differs from the language asked for when a page has no English file. */
export type DocPage = { slug: string; locale: Locale; title: string; order: number; summary: string; icon: string | null; parsed: ParsedDoc };

export type DocHit = { slug: string; page: string; heading: string; id: string | null; level: number };

/**
 * Every page in the language asked for, sorted by the `order` of its front matter. The files in `vi` are the canonical
 * list; an English request reads the `en` file and falls back to the Vietnamese one when it is missing (the page then
 * carries `locale: 'vi'`). apps/web read the folder on the server; here GET /api/v1/docs returns the files.
 */
export function buildDocPages(files: readonly DocFile[], locale: Locale): DocPage[] {
  const english = new Map(files.filter((file) => file.locale === 'en').map((file) => [file.slug, file.raw]));
  const pages: DocPage[] = [];
  for (const file of files) {
    if (file.locale !== 'vi') continue;
    const useEnglish = locale === 'en' && english.has(file.slug);
    const parsed = parseDoc(useEnglish ? (english.get(file.slug) ?? file.raw) : file.raw);
    pages.push({
      slug: file.slug,
      locale: useEnglish ? 'en' : 'vi',
      title: parsed.meta.title ?? parsed.headings[0]?.text ?? file.slug,
      order: parsed.meta.order ?? 99,
      summary: parsed.meta.summary ?? '',
      icon: parsed.meta.icon ?? null,
      parsed,
    });
  }
  return pages.sort((a, b) => a.order - b.order || a.slug.localeCompare(b.slug));
}

/** Titles and headings of every page, for the search box. The text is searched on the client, nothing is fetched. */
export function docHits(pages: DocPage[]): DocHit[] {
  const hits: DocHit[] = [];
  for (const page of pages) {
    hits.push({ slug: page.slug, page: page.title, heading: page.title, id: null, level: 1 });
    for (const heading of page.parsed.headings.filter((h: DocHeading) => h.level >= 2 && h.level <= 3)) {
      hits.push({ slug: page.slug, page: page.title, heading: heading.text, id: heading.id, level: heading.level });
    }
  }
  return hits;
}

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
