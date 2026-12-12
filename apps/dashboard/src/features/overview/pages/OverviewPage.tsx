import { CardGridFallback } from '@/components/common/PageFallback';
import { ErrorState } from '@/components/common/ErrorState';
import { useOverviewQuery } from '@/services/queries/overview/useOverviewQuery';
import { OverviewView } from '../components/OverviewView';

/** Overview (apps/web app/page.tsx): the page reads GET /api/v1/overview and renders the apps/web view. */
export function OverviewPage() {
  const query = useOverviewQuery();
  if (query.isPending) return <CardGridFallback count={3} />;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  return <OverviewView data={query.data} />;
}
