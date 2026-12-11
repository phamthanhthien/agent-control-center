import type { ReactNode } from 'react';
import { ErrorState } from '@/components/common/ErrorState';
import { PageSkeleton } from '@/components/common/PageSkeleton';

/** Loading and error state shared by the Library pages: a query that has not answered yet, or failed. */
export function LibraryGate({
  query,
  rows = 6,
  children,
}: {
  query: { isPending: boolean; isError: boolean; error: unknown; refetch: () => unknown };
  rows?: number;
  children: ReactNode;
}) {
  if (query.isPending) return <PageSkeleton cards={0} rows={rows} />;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  return <>{children}</>;
}
