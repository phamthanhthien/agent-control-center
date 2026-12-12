import { createFileRoute } from '@tanstack/react-router';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { repoSearchSchema } from '@/features/workspaces/lib/workspaces-search';
import { WorkspacePage } from '@/features/workspaces/pages/WorkspacePage';
import { repoHandoffQueryOptions } from '@/services/queries/handoffs/useRepoHandoffQuery';
import { workspaceQueryOptions } from '@/services/queries/workspaces/useWorkspaceQuery';

export const Route = createFileRoute('/workspaces/$id')({
  // The tab lives in the URL (?tab=rules|tools|drift|sessions|memory|budget|speckit), validated here.
  validateSearch: repoSearchSchema,
  loader: ({ context, params }) =>
    Promise.all([
      context.queryClient.ensureQueryData(workspaceQueryOptions(params.id)),
      context.queryClient.ensureQueryData(repoHandoffQueryOptions(params.id)),
    ]).catch(() => undefined),
  pendingComponent: () => <PageSkeleton cards={0} rows={5} />,
  component: WorkspacePage,
});
