import { Suspense } from 'react';
import { connection } from 'next/server';
import { ListFallback } from '@/components/common/page-fallback';
import { SessionsView } from '@/features/sessions/components/sessions';
import { readSessions } from '@/lib/server/sessions';

export default function SessionsPage() {
  return (
    <Suspense fallback={<ListFallback rows={8} />}>
      <Sessions />
    </Suspense>
  );
}

async function Sessions() {
  await connection();
  return <SessionsView data={await readSessions()} />;
}
