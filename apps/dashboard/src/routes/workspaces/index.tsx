import { createFileRoute } from '@tanstack/react-router';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { WorkspacesPage } from '@/features/workspaces/pages/WorkspacesPage';
import { workspacesQueryOptions } from '@/services/queries/workspaces/useWorkspacesQuery';

// The Drift tab and the Add dialog are the URL hash (#drift, #add), as in apps/web.
export const Route = createFileRoute('/workspaces/')({
  loader: ({ context }) => context.queryClient.ensureQueryData(workspacesQueryOptions()).catch(() => undefined),
  pendingComponent: () => <PageSkeleton cards={0} rows={8} />,
  component: WorkspacesPage,
});
