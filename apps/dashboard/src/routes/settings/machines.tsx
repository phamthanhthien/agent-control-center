import { createFileRoute } from '@tanstack/react-router';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { MachinesPage } from '@/features/settings/pages/MachinesPage';
import { machinesQueryOptions } from '@/services/queries/setup/useMachinesQuery';
import { workspacesQueryOptions } from '@/services/queries/workspaces/useWorkspacesQuery';

export const Route = createFileRoute('/settings/machines')({
  loader: ({ context }) =>
    Promise.all([context.queryClient.ensureQueryData(machinesQueryOptions()), context.queryClient.ensureQueryData(workspacesQueryOptions())]).catch(
      () => undefined
    ),
  pendingComponent: () => <PageSkeleton cards={2} rows={4} />,
  component: MachinesPage,
});
