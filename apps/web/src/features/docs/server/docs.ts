import 'server-only';
import fs from 'node:fs';
import path from 'node:path';
import { parseDoc, type DocHeading, type ParsedDoc } from '@/features/docs/lib/markdown';

export type DocPage = { slug: string; title: string; order: number; summary: string; parsed: ParsedDoc };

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

/** Every page, sorted by the `order` of its front matter. A packaged install without the folder gets an empty list. */
export function readDocPages(dir: string | null = docsDir()): DocPage[] {
  if (!dir) return [];
  const pages: DocPage[] = [];
  for (const file of fs.readdirSync(/* turbopackIgnore: true */ dir)) {
    if (!file.endsWith('.md')) continue;
    const slug = file.slice(0, -3);
    const parsed = parseDoc(fs.readFileSync(path.join(/* turbopackIgnore: true */ dir, file), 'utf8'));
    pages.push({
      slug,
      title: parsed.meta.title ?? parsed.headings[0]?.text ?? slug,
      order: parsed.meta.order ?? 99,
      summary: parsed.meta.summary ?? '',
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
