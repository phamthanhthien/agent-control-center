import { Suspense } from 'react';
import { connection } from 'next/server';
import { DetailFallback } from '@/components/common/page-fallback';
import { AgentsView } from '@/features/library/components/agents-view';
import { readAgents } from '@/features/library/server/registry';

export default function AgentsPage() {
  return (
    <Suspense fallback={<DetailFallback />}>
      <AgentsData />
    </Suspense>
  );
}

async function AgentsData() {
  await connection();
  return <AgentsView data={await readAgents()} />;
}
