import { createFileRoute } from '@tanstack/react-router';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { ToolsPage } from '@/features/library/pages/ToolsPage';
import { toolsQueryOptions } from '@/services/queries/library/useToolsQuery';

export const Route = createFileRoute('/library/tools')({
  loader: ({ context }) => context.queryClient.ensureQueryData(toolsQueryOptions()).catch(() => undefined),
  pendingComponent: () => <PageSkeleton cards={0} rows={6} />,
  component: ToolsPage,
});
