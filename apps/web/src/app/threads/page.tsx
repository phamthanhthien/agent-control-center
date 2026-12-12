import { Suspense } from 'react';
import { connection } from 'next/server';
import { acpEnabled } from '@acc/cli';
import { PageTabs } from '@/components/layout/page-tabs';
import { sessionTabs } from '@/components/layout/nav';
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
  return (
    <>
      <PageTabs tabs={sessionTabs(acpEnabled())} className="mx-auto max-w-[1440px]" />
      <ThreadsView data={await loadThreads()} />
    </>
  );
}
