import { createFileRoute } from '@tanstack/react-router';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { SpeckitDefaultsPage } from '@/features/speckit/pages/SpeckitDefaultsPage';
import { flowDefaultsQueryOptions } from '@/services/queries/speckit/useFlowDefaultsQuery';

export const Route = createFileRoute('/library/speckit/defaults')({
  loader: ({ context }) => context.queryClient.ensureQueryData(flowDefaultsQueryOptions()).catch(() => undefined),
  pendingComponent: () => <PageSkeleton cards={0} rows={4} />,
  component: SpeckitDefaultsPage,
});
