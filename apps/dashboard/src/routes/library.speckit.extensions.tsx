import { createFileRoute } from '@tanstack/react-router';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { SpeckitExtensionsPage } from '@/features/speckit/pages/SpeckitExtensionsPage';
import { speckitExtensionsQueryOptions } from '@/services/queries/speckit/useSpeckitExtensionsQuery';

export const Route = createFileRoute('/library/speckit/extensions')({
  loader: ({ context }) => context.queryClient.ensureQueryData(speckitExtensionsQueryOptions()).catch(() => undefined),
  pendingComponent: () => <PageSkeleton cards={0} rows={4} />,
  component: SpeckitExtensionsPage,
});
