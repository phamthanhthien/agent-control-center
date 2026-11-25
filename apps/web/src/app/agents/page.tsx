import { Suspense } from 'react';
import { connection } from 'next/server';
import { DetailFallback } from '@/components/page-fallback';
import { AgentsView } from '@/components/pages/registry/agents-view';
import { readAgents } from '@/lib/data/registry';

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
