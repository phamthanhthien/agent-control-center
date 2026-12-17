import { Suspense } from 'react';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { DetailFallback } from '@/components/common/page-fallback';
import { MemoryDetailView } from '@/features/memory/components/memory-detail';
import { readMemoryDetail } from '@/features/memory/server/memory';

export default function MemoryDetailRoute({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<DetailFallback />}>
      <Detail params={params} />
    </Suspense>
  );
}

async function Detail({ params }: { params: Promise<{ id: string }> }) {
  await connection();
  const id = decodeURIComponent((await params).id);
  const data = await readMemoryDetail(id);
  if (!data) notFound();
  return <MemoryDetailView data={data} />;
}
