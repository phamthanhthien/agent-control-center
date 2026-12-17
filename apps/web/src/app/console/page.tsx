import { Suspense } from 'react';
import { connection } from 'next/server';
import { DetailFallback } from '@/components/common/page-fallback';
import { sessionTabs } from '@/components/layout/nav';
import { PageTabs } from '@/components/layout/page-tabs';
import { AgentsView } from '@/features/console/components/agents-view';
import { ConsoleView } from '@/features/console/components/console-view';
import { readAgentsPage } from '@/features/console/server/agents';
import { SessionDetailView } from '@/features/sessions/components/session-detail';
import { readConsoleData } from '@/lib/server/integrations';
import { readSessionDetail } from '@/lib/server/sessions';

export default function AgentConsolePage({ searchParams }: { searchParams: Promise<{ session?: string }> }) {
  return (
    <Suspense fallback={<DetailFallback />}>
      <ConsoleContent searchParams={searchParams} />
    </Suspense>
  );
}

/**
 * With `experimental.acp` off this is the old layout mockup. With it on, it is the Agents page: the chat and approval cards
 * of `AgentsView`, and the Sessions timeline of the selected session (live, from its own stream) as the step list.
 */
async function ConsoleContent({ searchParams }: { searchParams: Promise<{ session?: string }> }) {
  await connection();
  const { session } = await searchParams;
  const data = await readAgentsPage(session);
  if (!data.enabled) return <ConsoleView data={await readConsoleData()} />;
  const detail = session && data.state ? await readSessionDetail(session) : null;
  return (
    <AgentsView data={data} selected={session ?? null} tabs={<PageTabs tabs={sessionTabs(true)} className="mb-4 shrink-0" />}>
      {detail ? <SessionDetailView data={detail} embedded fill /> : null}
    </AgentsView>
  );
}
