import { Suspense } from 'react';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { DetailFallback } from '@/components/page-fallback';
import { MemoryDetailView } from '@/components/pages/memory/memory-detail';
import { readMemoryDetail } from '@/lib/memory';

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
  const data = readMemoryDetail(id);
  if (!data) notFound();
  return <MemoryDetailView data={data} />;
}
