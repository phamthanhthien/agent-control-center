import { Suspense } from 'react';
import { connection } from 'next/server';
import { LIBRARY_NAV } from '@/components/layout/nav';
import { Subnav } from '@/components/layout/subnav';
import { readLibraryCounts } from '@/features/library/server/counts';

export default function LibraryLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="-m-6 flex min-h-[calc(100vh-3.25rem)]">
      <Suspense fallback={<Subnav title="lib_title" base="/library" groups={LIBRARY_NAV} />}>
        <LibrarySubnav />
      </Suspense>
      <div className="min-w-0 flex-1 px-9 pt-6 pb-28">{children}</div>
    </div>
  );
}

async function LibrarySubnav() {
  await connection();
  return <Subnav title="lib_title" base="/library" groups={LIBRARY_NAV} counts={readLibraryCounts()} />;
}
