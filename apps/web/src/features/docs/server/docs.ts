import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import type { Locale } from '@/lib/i18n/locale';
import { parseDoc, type DocHeading, type ParsedDoc } from '@/features/docs/lib/markdown';

/** `locale` is the language of the text; it differs from the language asked for when a page has no English file. */
export type DocPage = { slug: string; locale: Locale; title: string; order: number; summary: string; icon: string | null; parsed: ParsedDoc };

export type DocHit = { slug: string; page: string; heading: string; id: string | null; level: number };

/** The folder that holds the markdown: `docs/features` of the repo, found from the working directory upwards. */
export function docsDir(start: string = process.cwd()): string | null {
  let dir = path.resolve(/* turbopackIgnore: true */ start);
  for (let depth = 0; depth < 6; depth += 1) {
    const candidate = path.join(/* turbopackIgnore: true */ dir, 'docs', 'features');
    if (fs.existsSync(candidate)) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

/** The folder of the English versions, next to the Vietnamese files. */
export const EN_DIR = 'en';

/**
 * Every page in the language asked for, sorted by the `order` of its front matter. The Vietnamese files are the
 * canonical list; an English request reads `en/<slug>.md` and falls back to the Vietnamese file when it is missing
 * (the page then carries `locale: 'vi'`). A packaged install without the folder gets an empty list.
 */
export function readDocPages(locale: Locale = 'vi', dir: string | null = docsDir()): DocPage[] {
  if (!dir) return [];
  const pages: DocPage[] = [];
  for (const file of fs.readdirSync(/* turbopackIgnore: true */ dir)) {
    if (!file.endsWith('.md')) continue;
    const slug = file.slice(0, -3);
    const english = path.join(/* turbopackIgnore: true */ dir, EN_DIR, file);
    const useEnglish = locale === 'en' && fs.existsSync(english);
    const parsed = parseDoc(fs.readFileSync(useEnglish ? english : path.join(/* turbopackIgnore: true */ dir, file), 'utf8'));
    pages.push({
      slug,
      locale: useEnglish ? 'en' : 'vi',
      title: parsed.meta.title ?? parsed.headings[0]?.text ?? slug,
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
