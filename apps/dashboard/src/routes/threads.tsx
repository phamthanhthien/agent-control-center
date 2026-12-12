import { createFileRoute } from '@tanstack/react-router';
import { ListFallback } from '@/components/common/PageFallback';
import { ThreadsPage } from '@/features/sessions/pages/ThreadsPage';
import { threadsQueryOptions } from '@/services/queries/handoffs/useThreadsQuery';

export const Route = createFileRoute('/threads')({
  loader: ({ context }) => context.queryClient.ensureQueryData(threadsQueryOptions()).catch(() => undefined),
  pendingComponent: () => <ListFallback rows={6} />,
  component: ThreadsPage,
});
