import { queryOptions, useQuery } from '@tanstack/react-query';
import { getBudgetTrend } from '@/services/api/budget';
import { budgetKeys } from './query-keys';

export const budgetTrendQueryOptions = (id: string) =>
  queryOptions({
    queryKey: budgetKeys.trend(id),
    queryFn: ({ signal }) => getBudgetTrend(id, signal),
    meta: { ignoreError: true },
  });

/** `enabled` keeps the read for when its tab is open. */
export function useBudgetTrendQuery(id: string, enabled = true) {
  return useQuery({ ...budgetTrendQueryOptions(id), enabled });
}
