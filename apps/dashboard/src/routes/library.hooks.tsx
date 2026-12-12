import { createFileRoute } from '@tanstack/react-router';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { McpPage } from '@/features/library/pages/McpPage';
import { mcpQueryOptions } from '@/services/queries/library/useMcpQuery';

export const Route = createFileRoute('/library/hooks')({
  loader: ({ context }) => context.queryClient.ensureQueryData(mcpQueryOptions()).catch(() => undefined),
  pendingComponent: () => <PageSkeleton cards={0} rows={5} />,
  component: () => <McpPage section="hooks" />,
});
