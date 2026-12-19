import { getRouteApi } from '@tanstack/react-router';
import { ErrorState } from '@/components/common/ErrorState';
import { DetailFallback } from '@/components/common/PageFallback';
import { NotFoundPage } from '@/features/placeholder/pages/NotFoundPage';
import { ApiError } from '@/services/api/client';
import { useRepoHandoffQuery } from '@/services/queries/handoffs/useRepoHandoffQuery';
import { useTargetsQuery } from '@/services/queries/integrations/useTargetsQuery';
import { useSwitchesQuery } from '@/services/queries/library/useSwitchesQuery';
import { useRepoMemoryQuery } from '@/services/queries/memory/useRepoMemoryQuery';
import { useHookHealthQuery } from '@/services/queries/sessions/useHookHealthQuery';
import { useSessionsQuery } from '@/services/queries/sessions/useSessionsQuery';
import { useSpeckitQuery } from '@/services/queries/speckit/useSpeckitQuery';
import { useProjectOnlyQuery } from '@/services/queries/workspaces/useProjectOnlyQuery';
import { useWorkspaceHomeQuery } from '@/services/queries/homes/useHomesQuery';
import { useWorkspaceQuery } from '@/services/queries/workspaces/useWorkspaceQuery';
import { RepoMemoryTab } from '@/features/memory/components/RepoMemory';
import { currentStage } from '@/features/speckit/lib/speckit';
import type { SwitchData, WorkflowFeature } from '@/services/api/types';
import { BudgetTab } from '../components/BudgetTab';
import { HomeLine } from '../components/HomeLine';
import { RepoPage } from '../components/RepoPage';
import { REPO_TABS, type RepoTab } from '../components/repo-tabs';
import { toMonitor } from '../lib/monitor';

const route = getRouteApi('/workspaces/$id');

/** Skills one request reads; the server caps it at 500. */
const SKILLS = 500;

/** One workspace (apps/web app/workspaces/[id]/page.tsx): the workspace, its switches, sessions, handoff and the tab in the URL, shown by the apps/web view. */
export function WorkspacePage() {
  const { id } = route.useParams();
  const { tab: tabParam } = route.useSearch();
  const tab: RepoTab = REPO_TABS.find((item) => item.id === tabParam)?.id ?? 'rules';
  const workspace = useWorkspaceQuery(id);
  const targets = useTargetsQuery();
  const handoff = useRepoHandoffQuery(id);
  const switches = useSwitchesQuery(0, SKILLS);
  const sessions = useSessionsQuery({ repo: id, range: '0' });
  const health = useHookHealthQuery();
  const memory = useRepoMemoryQuery(id, tab === 'memory');
  const speckit = useSpeckitQuery(tab === 'speckit');
  const projectOnly = useProjectOnlyQuery(id);
  // Optional: a failure here leaves out the Home line and nothing else.
  const home = useWorkspaceHomeQuery(id);
  if (workspace.isPending || switches.isPending || sessions.isPending) return <DetailFallback />;
  if (workspace.isError) {
    // apps/web answers notFound() for an unknown workspace.
    if (workspace.error instanceof ApiError && workspace.error.status === 404) return <NotFoundPage />;
    return <ErrorState error={workspace.error} onRetry={() => void workspace.refetch()} />;
  }
  const monitor = toMonitor(
    workspace.data,
    workspace.dataUpdatedAt,
    (targets.data?.cards ?? []).map((card) => ({ id: card.id, enabled: card.enabled }))
  );
  const repo = monitor.repos.find((item) => item.id === id);
  if (!repo) return <NotFoundPage />;
  if (switches.isError || sessions.isError)
    return <ErrorState error={switches.error ?? sessions.error} onRetry={() => void (switches.isError ? switches.refetch() : sessions.refetch())} />;
  const features: WorkflowFeature[] = (speckit.data?.specs ?? [])
    .filter((spec) => spec.workspace === id)
    .map((spec) => ({
      id: spec.name,
      name: spec.name,
      stage: currentStage(spec.phases),
      tasksDone: spec.done,
      tasksTotal: spec.total,
      skipClarify: spec.skipClarify,
      agent: spec.agent,
      sessions: [],
    }));
  return (
    <RepoPage
      data={{
        monitor: { nowMs: monitor.nowMs, rulesVersion: monitor.rulesVersion, targets: monitor.targets, drift: monitor.drift, driftFiles: monitor.driftFiles },
        repo,
        repoIds: monitor.repoIds,
        tab,
        switches: switches.data as SwitchData,
        sessions: sessions.data.rows.filter((item) => item.repo === id),
        health: health.data?.rows ?? [],
        features,
        handoff: handoff.data ?? null,
        memory: memory.data ? { total: memory.data.counts.all, tab: <RepoMemoryTab data={memory.data} /> } : null,
        // The stored mode with its kept items and the picker; until it answers, the mode alone with nothing kept.
        projectOnly: projectOnly.data ?? { setting: { on: repo.projectOnly, keep: [] }, options: [] },
        budget: tab === 'budget' ? <BudgetTab id={id} /> : null,
        home: home.data ? <HomeLine workspaceId={id} data={home.data} /> : null,
      }}
    />
  );
}
