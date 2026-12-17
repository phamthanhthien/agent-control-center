import { Suspense } from 'react';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { DetailFallback } from '@/components/common/page-fallback';
import { RepoPage } from '@/features/workspaces/components/repo-page';
import { REPO_TABS, type RepoTab } from '@/features/workspaces/components/repo-tabs';
import { readMonitor } from '@/lib/server/monitor';
import { readSwitchData } from '@/lib/server/switches';
import { loadRepoHandoff } from '@/lib/server/handoff';
import { RepoBudgetTab } from '@/features/budget/components/repo-budget';
import { readRepoBudget } from '@/features/budget/server/budget';
import { RepoMemoryTab } from '@/features/memory/components/repo-memory';
import { readRepoMemory } from '@/features/memory/server/memory';
import { readSessions, readWorkflowPage } from '@/lib/server/sessions';
import { readProjectOnlyView } from '@/features/workspaces/server/project-only';

export default function RepoRoute({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
  return (
    <Suspense fallback={<DetailFallback />}>
      <Repo params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function Repo({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
  await connection();
  const id = decodeURIComponent((await params).id);
  const { tab: tabParam } = await searchParams;
  const tab: RepoTab = REPO_TABS.find((item) => item.id === tabParam)?.id ?? 'rules';
  const monitor = await readMonitor(id);
  const repo = monitor.repos.find((item) => item.id === id);
  if (!repo) notFound();
  const memory = tab === 'memory' ? await readRepoMemory(id) : null;
  const budget = tab === 'budget' ? await readRepoBudget(id) : null;
  const [switches, sessions, workflow] = await Promise.all([readSwitchData(), readSessions(), tab === 'speckit' ? readWorkflowPage(id) : null]);
  return (
    <RepoPage
      data={{
        monitor: { nowMs: monitor.nowMs, rulesVersion: monitor.rulesVersion, targets: monitor.targets, drift: monitor.drift, driftFiles: monitor.driftFiles },
        repo,
        repoIds: monitor.repoIds,
        tab,
        switches,
        sessions: sessions.sessions.filter((item) => item.repo === id),
        health: sessions.health,
        features: workflow?.features ?? [],
        handoff: await loadRepoHandoff(id),
        memory: memory ? { total: memory.counts.all, tab: <RepoMemoryTab data={memory} /> } : null,
        projectOnly: readProjectOnlyView(id),
        budget: budget ? <RepoBudgetTab data={budget} nowMs={monitor.nowMs} /> : null,
      }}
    />
  );
}
