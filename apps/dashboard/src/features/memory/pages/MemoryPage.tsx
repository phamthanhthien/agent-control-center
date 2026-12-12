import { getRouteApi } from '@tanstack/react-router';
import { ErrorState } from '@/components/common/ErrorState';
import { ListFallback } from '@/components/common/PageFallback';
import { ApiError } from '@/services/api/client';
import { useMemoryListQuery } from '@/services/queries/memory/useMemoryListQuery';
import { MemoryView } from '../components/MemoryView';
import { emptyMemoryList } from '../lib/memory-empty';
import { toMemoryQuery } from '../lib/memory-search';

const route = getRouteApi('/memory/');

/** Memory (apps/web app/memory/page.tsx): GET /api/v1/memory/list for the tab and filters in the URL, shown by the apps/web view. */
export function MemoryPage() {
  const search = route.useSearch();
  const list = useMemoryListQuery(toMemoryQuery(search));
  if (list.isPending) return <ListFallback rows={8} />;
  // No database yet answers 503 unavailable: that is an empty state, not an error.
  const noDatabase = list.isError && list.error instanceof ApiError && list.error.code === 'unavailable';
  if (list.isError && !noDatabase) return <ErrorState error={list.error} onRetry={() => void list.refetch()} />;
  return <MemoryView data={list.data ?? emptyMemoryList(search.tab)} />;
}
