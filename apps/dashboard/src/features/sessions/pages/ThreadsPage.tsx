import { ErrorState } from '@/components/common/ErrorState';
import { ListFallback } from '@/components/common/PageFallback';
import { PageTabs } from '@/components/layout/PageTabs';
import { sessionTabs } from '@/components/layout/nav';
import { ApiError } from '@/services/api/client';
import { useThreadsQuery } from '@/services/queries/handoffs/useThreadsQuery';
import { useShellQuery } from '@/services/queries/shell/useShellQuery';
import { ThreadsView } from '../components/ThreadsView';

/** Threads (apps/web app/threads/page.tsx): GET /api/v1/threads, shown by the apps/web view under the Sessions tabs. */
export function ThreadsPage() {
  const query = useThreadsQuery();
  const acp = useShellQuery().data?.acp ?? false;
  if (query.isPending) return <ListFallback rows={6} />;
  // No database yet answers 503 unavailable: apps/web shows the empty list then.
  const noDatabase = query.isError && query.error instanceof ApiError && query.error.code === 'unavailable';
  if (query.isError && !noDatabase) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  return (
    <>
      <PageTabs tabs={sessionTabs(acp)} className="mx-auto max-w-[1440px]" />
      <ThreadsView data={query.data ?? { nowMs: Date.now(), threads: [] }} />
    </>
  );
}
