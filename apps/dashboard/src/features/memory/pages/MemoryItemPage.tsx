import { getRouteApi } from '@tanstack/react-router';
import { ErrorState } from '@/components/common/ErrorState';
import { DetailFallback } from '@/components/common/PageFallback';
import { ComingSoonPage } from '@/features/placeholder/pages/ComingSoonPage';
import { ApiError } from '@/services/api/client';
import { useMemoryItemQuery } from '@/services/queries/memory/useMemoryItemQuery';
import { MemoryDetailView } from '../components/MemoryDetail';

const route = getRouteApi('/memory/$id');

/** One memory (apps/web app/memory/[id]/page.tsx): GET /api/v1/memory/items/:id, shown by the apps/web view. */
export function MemoryItemPage() {
  const { id } = route.useParams();
  const query = useMemoryItemQuery(id);
  if (query.isPending) return <DetailFallback />;
  if (query.isError) {
    // apps/web answers notFound() for an unknown memory.
    if (query.error instanceof ApiError && query.error.status === 404) return <ComingSoonPage />;
    return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  }
  return <MemoryDetailView data={query.data} />;
}
