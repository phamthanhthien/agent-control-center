import { Suspense } from 'react';
import { connection } from 'next/server';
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
  return <SessionsView data={await readSessionsPage(await searchParams)} />;
}
