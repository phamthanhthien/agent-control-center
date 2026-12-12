import { createFileRoute } from '@tanstack/react-router';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { SessionRecallsPage } from '@/features/memory/pages/SessionRecallsPage';
import { sessionRecallsQueryOptions } from '@/services/queries/memory/useSessionRecallsQuery';

export const Route = createFileRoute('/memory/sessions/$id')({
  loader: ({ context, params }) => context.queryClient.ensureQueryData(sessionRecallsQueryOptions(params.id)).catch(() => undefined),
  pendingComponent: () => <PageSkeleton cards={0} rows={4} />,
  component: SessionRecallsPage,
});
