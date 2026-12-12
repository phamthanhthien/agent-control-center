import { createFileRoute } from '@tanstack/react-router';
import { DetailFallback } from '@/components/common/PageFallback';
import { SessionDetailPage } from '@/features/sessions/pages/SessionDetailPage';
import { sessionRecallsQueryOptions } from '@/services/queries/memory/useSessionRecallsQuery';
import { sessionDetailQueryOptions } from '@/services/queries/sessions/useSessionDetailQuery';

export const Route = createFileRoute('/sessions/$id')({
  // The detail first; the handoff card needs its workspace, so the page reads it once the detail is in.
  loader: ({ context, params }) =>
    Promise.all([
      context.queryClient.ensureQueryData(sessionDetailQueryOptions(params.id)),
      context.queryClient.ensureQueryData(sessionRecallsQueryOptions(params.id)),
    ]).catch(() => undefined),
  pendingComponent: () => <DetailFallback />,
  component: SessionDetailPage,
});
