import { queryOptions, useQuery } from '@tanstack/react-query';
import { getOverview } from '@/services/api/overview';
import { overviewKeys } from './query-keys';

export const overviewQueryOptions = () =>
  queryOptions({
    queryKey: overviewKeys.report(),
    queryFn: ({ signal }) => getOverview(signal),
    // The page handles its own error state (server not running).
    meta: { ignoreError: true },
  });

export function useOverviewQuery() {
  return useQuery(overviewQueryOptions());
}
