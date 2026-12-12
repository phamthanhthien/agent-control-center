import { createFileRoute } from '@tanstack/react-router';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { AgentsPage } from '@/features/library/pages/AgentsPage';
import { agentsQueryOptions } from '@/services/queries/library/useAgentsQuery';

export const Route = createFileRoute('/library/agents')({
  loader: ({ context }) => context.queryClient.ensureQueryData(agentsQueryOptions()).catch(() => undefined),
  pendingComponent: () => <PageSkeleton cards={0} rows={6} />,
  component: AgentsPage,
});
