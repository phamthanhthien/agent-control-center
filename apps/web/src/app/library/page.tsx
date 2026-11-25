import { Suspense } from 'react';
import { connection } from 'next/server';
import { LibraryView } from '@/components/pages/registry/library-view';
import { readLibrary } from '@/lib/data/registry';

export default function LibraryPage() {
  return (
    <Suspense fallback={<div data-page="library" className="-m-6 h-[calc(100vh-3.25rem)]" />}>
      <LibraryData />
    </Suspense>
  );
}

async function LibraryData() {
  await connection();
  return <LibraryView data={await readLibrary()} />;
}
