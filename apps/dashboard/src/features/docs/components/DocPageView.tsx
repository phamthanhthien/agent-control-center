import { SectionMotion } from '@/components/common/SectionMotion';
import { DocBody } from '@/features/docs/components/DocBody';
import { DocNotice } from '@/features/docs/components/DocNotice';
import { DocPager, type PagerLink } from '@/features/docs/components/DocPager';
import { DocSearch } from '@/features/docs/components/DocSearch';
import { DocToc } from '@/features/docs/components/DocToc';
import type { Locale } from '@/lib/i18n/locale';
import { docHits, type DocPage } from '@/features/docs/lib/docs';

const link = (page: DocPage | undefined): PagerLink | null =>
  page ? { href: page.slug === 'index' ? '/docs' : `/docs/${encodeURIComponent(page.slug)}`, title: page.title } : null;

/** One markdown page (`locale` is the language asked for; the page may be in Vietnamese when it has no English file): search box, the rendered body, the pager and the table of contents of its headings. */
export function DocPageView({ pages, slug, locale }: { pages: DocPage[]; slug: string; locale: Locale }) {
  const index = pages.findIndex((page) => page.slug === slug);
  const page = pages[index];
  if (!page) return null;
  return (
    <div className="flex min-w-0 gap-10">
      <SectionMotion as="article" index={0} className="max-w-3xl min-w-0 flex-1 [overflow-wrap:anywhere] break-words">
        {page.locale !== locale ? <DocNotice /> : null}
        <DocSearch hits={docHits(pages)} />
        <DocBody blocks={page.parsed.blocks} />
        <DocPager prev={link(pages[index - 1])} next={link(pages[index + 1])} />
      </SectionMotion>
      <SectionMotion as="aside" index={1} className="hidden w-56 shrink-0 xl:block">
        <DocToc headings={page.parsed.headings} />
      </SectionMotion>
    </div>
  );
}
