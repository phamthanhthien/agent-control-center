import { Suspense } from 'react';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { DetailFallback } from '@/components/common/page-fallback';
import { SessionDetailView } from '@/features/sessions/components/session-detail';
import { loadSessionHandoff } from '@/lib/server/handoff';
import { readSessionRecalls } from '@/features/memory/server/memory';
import { readSessionDetail } from '@/lib/server/sessions';

export default function SessionPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<DetailFallback />}>
      <SessionContent params={params} />
    </Suspense>
  );
}

async function SessionContent({ params }: { params: Promise<{ id: string }> }) {
  await connection();
  const { id } = await params;
  const data = await readSessionDetail(decodeURIComponent(id));
  if (!data) notFound();
  return <SessionDetailView data={data} handoff={await loadSessionHandoff(data.id, data.repo)} recalls={await readSessionRecalls(data.id)} />;
}
