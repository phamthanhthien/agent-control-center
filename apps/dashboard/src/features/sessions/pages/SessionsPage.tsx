import { getRouteApi } from '@tanstack/react-router';
import { ErrorState } from '@/components/common/ErrorState';
import { ListFallback } from '@/components/common/PageFallback';
import { PageTabs } from '@/components/layout/PageTabs';
import { sessionTabs } from '@/components/layout/nav';
import { ApiError } from '@/services/api/client';
import { useHookHealthQuery } from '@/services/queries/sessions/useHookHealthQuery';
import { useSessionsQuery } from '@/services/queries/sessions/useSessionsQuery';
import { useShellQuery } from '@/services/queries/shell/useShellQuery';
import { SessionsView } from '../components/SessionsView';
import { toSessionsQuery } from '../lib/sessions-search';
import { sessionsPageData } from '../lib/sessions-state';

const route = getRouteApi('/sessions/');

/** Sessions (apps/web app/sessions/page.tsx): GET /api/v1/sessions and GET /api/v1/hooks/health, shown by the apps/web view. */
export function SessionsPage() {
  const query = toSessionsQuery(route.useSearch());
  const list = useSessionsQuery(query);
  const health = useHookHealthQuery();
  const acp = useShellQuery().data?.acp ?? false;
  if (list.isPending || health.isPending) return <ListFallback rows={8} />;
  // No database yet answers 503 unavailable: that is an empty state, not an error.
  const noDatabase = list.isError && list.error instanceof ApiError && list.error.code === 'unavailable';
  if (list.isError && !noDatabase) return <ErrorState error={list.error} onRetry={() => void list.refetch()} />;
  const data = sessionsPageData(list.data ?? null, health.data?.rows ?? [], query, Date.now());
  return (
    <>
      <PageTabs tabs={sessionTabs(acp)} className="mx-auto max-w-[1440px]" />
      <SessionsView data={data} />
    </>
  );
}
