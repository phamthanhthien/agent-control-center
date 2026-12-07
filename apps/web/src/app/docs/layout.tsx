import { Suspense } from 'react';
import { connection } from 'next/server';
import { Subnav } from '@/components/layout/subnav';
import { SubnavLoader } from '@/components/layout/subnav-loader';
import { DocsScrollProgress } from '@/features/docs/components/docs-scroll-progress';
import { readDocPages } from '@/features/docs/server/docs';
import { docsNav } from '@/features/docs/server/nav';
import { readLocale } from '@/lib/server/locale';

const CONTENT = 'min-w-0 flex-1 px-9 pt-6 pb-10';

/** The sub-navigation in the language of the dashboard, which the server only knows from the request's cookie. */
async function DocsSubnav({ children }: { children: React.ReactNode }) {
  await connection();
  const { groups, counts } = docsNav(readDocPages(await readLocale()));
  return (
    <SubnavLoader title="nav_docs" base="/docs" groups={groups} counts={counts} contentClassName={CONTENT}>
      {children}
    </SubnavLoader>
  );
}

export default function DocsLayout({ children }: { children: React.ReactNode }) {
  // Until the cookie is read the English list is shown (English is the default language).
  const { groups, counts } = docsNav(readDocPages('en'));
  return (
    <>
      <DocsScrollProgress />
      <Suspense
        fallback={
          <Subnav title="nav_docs" base="/docs" groups={groups} counts={counts} contentClassName={CONTENT}>
            {children}
          </Subnav>
        }
      >
        <DocsSubnav>{children}</DocsSubnav>
      </Suspense>
    </>
  );
}
