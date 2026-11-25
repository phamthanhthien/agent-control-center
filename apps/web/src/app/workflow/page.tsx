import { Suspense } from 'react';
import { connection } from 'next/server';
import { DetailFallback } from '@/components/page-fallback';
import { WorkflowView } from '@/components/pages/integrations/workflow-view';
import { readWorkflowData } from '@/lib/data/integrations';

export default function WorkflowPage({ searchParams }: { searchParams: Promise<{ ws?: string; spec?: string }> }) {
  return (
    <Suspense fallback={<DetailFallback />}>
      <WorkflowContent searchParams={searchParams} />
    </Suspense>
  );
}

async function WorkflowContent({ searchParams }: { searchParams: Promise<{ ws?: string; spec?: string }> }) {
  await connection();
  const { ws, spec } = await searchParams;
  const data = await readWorkflowData(ws, spec);
  return <WorkflowView key={`${data.workspace}/${data.feature}`} data={data} />;
}
