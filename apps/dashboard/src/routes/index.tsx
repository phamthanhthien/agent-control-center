import { createFileRoute } from '@tanstack/react-router';
import { CardGridFallback } from '@/components/common/PageFallback';
import { OverviewPage } from '@/features/overview/pages/OverviewPage';
import { overviewQueryOptions } from '@/services/queries/overview/useOverviewQuery';

export const Route = createFileRoute('/')({
  // Prefetch on hover and on entry; a failed read is shown by the page, not thrown here.
  loader: ({ context }) => context.queryClient.ensureQueryData(overviewQueryOptions()).catch(() => undefined),
  pendingComponent: () => <CardGridFallback count={3} />,
  component: OverviewPage,
});
