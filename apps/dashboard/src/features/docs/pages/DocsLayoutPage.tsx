import { Outlet } from '@tanstack/react-router';
import { Subnav } from '@/components/layout/Subnav';
import { useDocPages } from '../hooks/useDocPages';
import { DocsScrollProgress } from '../components/DocsScrollProgress';
import { docsNav } from '../lib/docs';

const CONTENT = 'min-w-0 flex-1 overflow-x-hidden px-9 pt-6 pb-10';

/** Layout of every Docs page (apps/web app/docs/layout.tsx): the sub-navigation on the left, the page on the right. */
export function DocsLayoutPage({ defaultOpen }: { defaultOpen: boolean }) {
  const { pages } = useDocPages();
  const { groups, counts } = docsNav(pages);
  return (
    <>
      <DocsScrollProgress />
      <Subnav title="nav_docs" base="/docs" groups={groups} counts={counts} contentClassName={CONTENT} defaultOpen={defaultOpen}>
        <Outlet />
      </Subnav>
    </>
  );
}
