import { keepPreviousData, queryOptions, useQuery } from '@tanstack/react-query';
import { getInsights } from '@/services/api/insights';
import { insightsKeys } from './query-keys';

export const insightsQueryOptions = ({ from, to }: { from: string; to: string }) =>
  queryOptions({
    queryKey: insightsKeys.range(from, to),
    queryFn: ({ signal }) => getInsights({ from, to }, signal),
    // Keep the old range on screen while the next one loads.
    placeholderData: keepPreviousData,
    meta: { ignoreError: true },
  });

export function useInsightsQuery(range: { from: string; to: string }) {
  return useQuery(insightsQueryOptions(range));
}
