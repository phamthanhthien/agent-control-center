import { Suspense } from 'react';
import { connection } from 'next/server';
import { ListFallback } from '@/components/common/page-fallback';
import { MemoryView } from '@/features/memory/components/memory-view';
import { readMemoryList, type MemoryParams } from '@/features/memory/server/memory';

export default function MemoryPage({ searchParams }: { searchParams: Promise<MemoryParams> }) {
  return (
    <Suspense fallback={<ListFallback rows={8} />}>
      <Memory searchParams={searchParams} />
    </Suspense>
  );
}

async function Memory({ searchParams }: { searchParams: Promise<MemoryParams> }) {
  await connection();
  return <MemoryView data={await readMemoryList(await searchParams)} />;
}
