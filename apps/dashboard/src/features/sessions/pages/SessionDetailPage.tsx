import { getRouteApi } from '@tanstack/react-router';
import { ErrorState } from '@/components/common/ErrorState';
import { DetailFallback } from '@/components/common/PageFallback';
import { ComingSoonPage } from '@/features/placeholder/pages/ComingSoonPage';
import { ApiError } from '@/services/api/client';
import { useSessionHandoffQuery } from '@/services/queries/handoffs/useSessionHandoffQuery';
import { useSessionRecallsQuery } from '@/services/queries/memory/useSessionRecallsQuery';
import { useSessionDetailQuery } from '@/services/queries/sessions/useSessionDetailQuery';
import { SessionDetailView } from '../components/SessionDetail';

const route = getRouteApi('/sessions/$id');

/**
 * Session detail (apps/web app/sessions/[id]/page.tsx): GET /api/v1/sessions/:id/detail, the memories the session was
 * handed (GET /api/v1/memory/sessions/:id/recalls) and the handoff card of its thread, shown by the apps/web view.
 */
export function SessionDetailPage() {
  const { id } = route.useParams();
  const detail = useSessionDetailQuery(id);
  const recalls = useSessionRecallsQuery(id);
  const data = detail.data;
  const handoff = useSessionHandoffQuery(data?.repo ?? '', id, Boolean(data));
  if (detail.isPending) return <DetailFallback />;
  if (detail.isError) {
    // apps/web answers notFound() for an unknown session.
    if (detail.error instanceof ApiError && detail.error.status === 404) return <ComingSoonPage />;
    return <ErrorState error={detail.error} onRetry={() => void detail.refetch()} />;
  }
  return <SessionDetailView data={detail.data} handoff={handoff.data ?? undefined} recalls={recalls.data ?? undefined} />;
}
