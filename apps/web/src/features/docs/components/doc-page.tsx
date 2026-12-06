import { DocBody } from '@/features/docs/components/doc-body';
import { DocPager, type PagerLink } from '@/features/docs/components/doc-pager';
import { DocSearch } from '@/features/docs/components/doc-search';
import { DocToc } from '@/features/docs/components/doc-toc';
import { docHits, type DocPage } from '@/features/docs/server/docs';

const link = (page: DocPage | undefined): PagerLink | null =>
  page ? { href: page.slug === 'index' ? '/docs' : `/docs/${page.slug}`, title: page.title } : null;

/** One markdown page: search box, the rendered body, the pager and the table of contents of its headings. */
export function DocPageView({ pages, slug }: { pages: DocPage[]; slug: string }) {
  const index = pages.findIndex((page) => page.slug === slug);
  const page = pages[index];
  if (!page) return null;
  return (
    <div className="flex gap-10">
      <article className="max-w-3xl min-w-0 flex-1">
        <DocSearch hits={docHits(pages)} />
        <DocBody blocks={page.parsed.blocks} />
        <DocPager prev={link(pages[index - 1])} next={link(pages[index + 1])} />
      </article>
      <aside className="hidden w-56 shrink-0 xl:block">
        <DocToc headings={page.parsed.headings} />
      </aside>
    </div>
  );
}
