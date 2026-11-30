import { Suspense } from 'react';
import { connection } from 'next/server';
import { ListFallback } from '@/components/page-fallback';
import { ThreadsView } from '@/components/pages/monitor/threads';
import { readThreads } from '@/lib/server/handoff';

export default function ThreadsPage() {
  return (
    <Suspense fallback={<ListFallback rows={6} />}>
      <Threads />
    </Suspense>
  );
}

async function Threads() {
  await connection();
  return <ThreadsView data={readThreads()} />;
}
