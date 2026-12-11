import { Suspense } from 'react';
import { connection } from 'next/server';
import { ListFallback } from '@/components/common/page-fallback';
import { ThreadsView } from '@/features/sessions/components/threads';
import { loadThreads } from '@/lib/server/handoff';

export default function ThreadsPage() {
  return (
    <Suspense fallback={<ListFallback rows={6} />}>
      <Threads />
    </Suspense>
  );
}

async function Threads() {
  await connection();
  return <ThreadsView data={await loadThreads()} />;
}
