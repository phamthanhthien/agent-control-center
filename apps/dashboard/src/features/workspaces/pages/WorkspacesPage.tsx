import { ErrorState } from '@/components/common/ErrorState';
import { ListFallback } from '@/components/common/PageFallback';
import { ApiError } from '@/services/api/client';
import { useWorkspacesQuery } from '@/services/queries/workspaces/useWorkspacesQuery';
import { WorkspacesView } from '../components/Workspaces';
import { toMonitor } from '../lib/monitor';

/** Workspaces (apps/web app/workspaces/page.tsx): GET /api/v1/workspaces, shown by the apps/web view. */
export function WorkspacesPage() {
  const query = useWorkspacesQuery();
  if (query.isPending) return <ListFallback rows={6} />;
  // No database yet answers 503 unavailable: that is an empty state, not an error.
  const noDatabase = query.isError && query.error instanceof ApiError && query.error.code === 'unavailable';
  if (query.isError && !noDatabase) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  const monitor = toMonitor(
    query.data ?? { ids: [], workspaces: [], runs: [], drift: [], driftFiles: [], targets: [] },
    query.dataUpdatedAt || query.errorUpdatedAt
  );
  // Send the view only what it renders, as apps/web does.
  return <WorkspacesView data={{ nowMs: monitor.nowMs, rulesVersion: monitor.rulesVersion, repos: monitor.repos, drift: monitor.drift }} />;
}
