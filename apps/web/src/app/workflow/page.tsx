import { Suspense } from 'react';
import { connection } from 'next/server';
import { DetailFallback } from '@/components/page-fallback';
import { WorkflowView } from '@/components/pages/integrations/workflow-view';
import { readWorkflowPage } from '@/lib/sessions';

export default function WorkflowPage({ searchParams }: { searchParams: Promise<{ ws?: string }> }) {
  return (
    <Suspense fallback={<DetailFallback />}>
      <WorkflowContent searchParams={searchParams} />
    </Suspense>
  );
}

async function WorkflowContent({ searchParams }: { searchParams: Promise<{ ws?: string }> }) {
  await connection();
  const { ws } = await searchParams;
  const data = await readWorkflowPage(ws);
  return <WorkflowView key={data.repo ?? 'none'} data={data} />;
}
