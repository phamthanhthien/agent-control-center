import type { ReactNode } from 'react';
import { ErrorState } from '@/components/common/ErrorState';

/** Loading and error state shared by the Library pages: the page's own fallback (as apps/web's Suspense one) until the read answers, or the error. */
export function LibraryGate({
  query,
  fallback,
  children,
}: {
  query: { isPending: boolean; isError: boolean; error: unknown; refetch: () => unknown };
  fallback: ReactNode;
  children: ReactNode;
}) {
  if (query.isPending) return <>{fallback}</>;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  return <>{children}</>;
}
