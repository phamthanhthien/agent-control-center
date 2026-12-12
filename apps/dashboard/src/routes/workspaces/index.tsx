import { createFileRoute } from '@tanstack/react-router';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { workspacesSearchSchema } from '@/features/workspaces/lib/workspaces-search';
import { WorkspacesPage } from '@/features/workspaces/pages/WorkspacesPage';
import { workspacesQueryOptions } from '@/services/queries/workspaces/useWorkspacesQuery';

export const Route = createFileRoute('/workspaces/')({
  // Tab and filters live in the URL (?tab=&q=&status=&adapter=&sort=), validated here.
  validateSearch: workspacesSearchSchema,
  loader: ({ context }) => context.queryClient.ensureQueryData(workspacesQueryOptions()).catch(() => undefined),
  pendingComponent: () => <PageSkeleton cards={0} rows={8} />,
  component: WorkspacesPage,
});
