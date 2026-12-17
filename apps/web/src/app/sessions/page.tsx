import { Suspense } from 'react';
import { connection } from 'next/server';
import { acpEnabled } from '@acc/cli';
import { PageTabs } from '@/components/layout/page-tabs';
import { sessionTabs } from '@/components/layout/nav';
import { ListFallback } from '@/components/common/page-fallback';
import { SessionsView } from '@/features/sessions/components/sessions';
import { readSessionsPage, type SessionsParams } from '@/lib/server/sessions';

export default function SessionsPage({ searchParams }: { searchParams: Promise<SessionsParams> }) {
  return (
    <Suspense fallback={<ListFallback rows={8} />}>
      <Sessions searchParams={searchParams} />
    </Suspense>
  );
}

async function Sessions({ searchParams }: { searchParams: Promise<SessionsParams> }) {
  await connection();
  const data = await readSessionsPage(await searchParams);
  return (
    <>
      <PageTabs tabs={sessionTabs(acpEnabled())} className="mx-auto max-w-[1440px]" />
      <SessionsView data={data} />
    </>
  );
}
