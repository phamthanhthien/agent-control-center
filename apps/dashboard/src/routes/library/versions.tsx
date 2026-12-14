import { createFileRoute } from '@tanstack/react-router';
import { DetailFallback } from '@/components/common/PageFallback';
import { VersionsPage } from '@/features/library/pages/VersionsPage';
import { versionsQueryOptions } from '@/services/queries/library/useVersionsQuery';

export const Route = createFileRoute('/library/versions')({
  loader: ({ context }) => context.queryClient.ensureQueryData(versionsQueryOptions()).catch(() => undefined),
  pendingComponent: () => <DetailFallback />,
  component: VersionsPage,
});
