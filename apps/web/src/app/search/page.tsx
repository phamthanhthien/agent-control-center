import { Suspense } from 'react';
import { connection } from 'next/server';
import { ListFallback } from '@/components/common/page-fallback';
import { SearchView } from '@/features/search/components/search-view';
import { readSearchData } from '@/lib/server/system';

export default function SearchPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  return (
    <Suspense fallback={<ListFallback />}>
      <SearchContent searchParams={searchParams} />
    </Suspense>
  );
}

async function SearchContent({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  await connection();
  const { q } = await searchParams;
  const { docs, entries } = await readSearchData();
  return <SearchView docs={docs} entries={entries} initialQ={q ?? ''} />;
}
