import { createFileRoute } from '@tanstack/react-router';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { SpeckitPage } from '@/features/speckit/pages/SpeckitPage';
import { speckitQueryOptions } from '@/services/queries/speckit/useSpeckitQuery';

export const Route = createFileRoute('/library/speckit/preset')({
  loader: ({ context }) => context.queryClient.ensureQueryData(speckitQueryOptions()).catch(() => undefined),
  pendingComponent: () => <PageSkeleton cards={4} rows={5} />,
  component: SpeckitPage,
});
