import { Suspense } from 'react';
import { connection } from 'next/server';
import { LIBRARY_NAV } from '@/components/layout/nav';
import { Subnav } from '@/components/layout/subnav';
import { SubnavLoader } from '@/components/layout/subnav-loader';
import { QuickInstall } from '@/features/library/components/quick-install';
import { readLibraryCounts } from '@/features/library/server/counts';

const CONTENT = 'min-w-0 flex-1 px-9 pt-6 pb-28';

export default function LibraryLayout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense
      fallback={
        <Subnav title="lib_title" base="/library" groups={LIBRARY_NAV} contentClassName={CONTENT}>
          <QuickInstall />
          {children}
        </Subnav>
      }
    >
      <LibrarySubnav>{children}</LibrarySubnav>
    </Suspense>
  );
}

async function LibrarySubnav({ children }: { children: React.ReactNode }) {
  await connection();
  return (
    <SubnavLoader title="lib_title" base="/library" groups={LIBRARY_NAV} counts={readLibraryCounts()} contentClassName={CONTENT}>
      <QuickInstall />
      {children}
    </SubnavLoader>
  );
}
