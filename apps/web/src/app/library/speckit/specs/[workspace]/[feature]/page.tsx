import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { connection } from 'next/server';
import { DetailFallback } from '@/components/common/page-fallback';
import { SpecChat } from '@/features/console/components/spec-chat';
import { readAgentsPage } from '@/features/console/server/agents';
import { SpecFlowView } from '@/features/library/components/spec-flow-view';
import { readSpecFlowPage } from '@/features/library/server/speckit-flow';
import { SessionDetailView } from '@/features/sessions/components/session-detail';
import { readSessionDetail } from '@/lib/server/sessions';

type Params = Promise<{ workspace: string; feature: string }>;

export default function SpecFlowPage({ params, searchParams }: { params: Params; searchParams: Promise<{ session?: string }> }) {
  return (
    <Suspense fallback={<DetailFallback />}>
      <SpecFlowContent params={params} searchParams={searchParams} />
    </Suspense>
  );
}

/** The flow of one spec on the left and the ACP chat on the right. The page builds the chat so `library` never imports `console`. */
async function SpecFlowContent({ params, searchParams }: { params: Params; searchParams: Promise<{ session?: string }> }) {
  await connection();
  const [{ workspace, feature }, { session }] = await Promise.all([params, searchParams]);
  const workspaceId = decodeURIComponent(workspace);
  const featureId = decodeURIComponent(feature);
  const data = await readSpecFlowPage(workspaceId, featureId);
  if (!data) notFound();
  const agents = await readAgentsPage(session);
  const detail = session && agents.state ? await readSessionDetail(session) : null;
  const basePath = `/library/speckit/specs/${encodeURIComponent(workspaceId)}/${encodeURIComponent(featureId)}`;
  return (
    <SpecFlowView
      data={data}
      chat={
        <SpecChat
          data={agents}
          workspaceId={workspaceId}
          context={data.context}
          defaultAgent={data.flow.flowAssignment.agent}
          selected={session ?? null}
          basePath={basePath}
        >
          {detail ? <SessionDetailView data={detail} embedded /> : null}
        </SpecChat>
      }
    />
  );
}
