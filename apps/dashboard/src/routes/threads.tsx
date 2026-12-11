import { createFileRoute } from '@tanstack/react-router';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { ThreadsPage } from '@/features/handoffs/pages/ThreadsPage';
import { threadsQueryOptions } from '@/services/queries/handoffs/useThreadsQuery';

export const Route = createFileRoute('/threads')({
  loader: ({ context }) => context.queryClient.ensureQueryData(threadsQueryOptions()).catch(() => undefined),
  pendingComponent: () => <PageSkeleton cards={0} rows={6} />,
  component: ThreadsPage,
});
