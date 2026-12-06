import { Suspense } from 'react';
import { Subnav } from '@/components/layout/subnav';
import { SubnavLoader } from '@/components/layout/subnav-loader';
import { readDocPages } from '@/features/docs/server/docs';
import { docsNav } from '@/features/docs/server/nav';

const CONTENT = 'min-w-0 flex-1 px-9 py-6';

export default function DocsLayout({ children }: { children: React.ReactNode }) {
  const { groups, counts } = docsNav(readDocPages());
  return (
    <Suspense
      fallback={
        <Subnav title="nav_docs" base="/docs" groups={groups} counts={counts} contentClassName={CONTENT}>
          {children}
        </Subnav>
      }
    >
      <SubnavLoader title="nav_docs" base="/docs" groups={groups} counts={counts} contentClassName={CONTENT}>
        {children}
      </SubnavLoader>
    </Suspense>
  );
}
