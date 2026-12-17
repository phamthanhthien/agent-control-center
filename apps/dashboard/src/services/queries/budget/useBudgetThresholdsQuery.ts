import { queryOptions, useQuery } from '@tanstack/react-query';
import { getBudgetThresholds } from '@/services/api/budget';
import { budgetKeys } from './query-keys';

export const budgetThresholdsQueryOptions = () =>
  queryOptions({
    queryKey: budgetKeys.thresholds(),
    queryFn: ({ signal }) => getBudgetThresholds(signal),
    meta: { ignoreError: true },
  });

export function useBudgetThresholdsQuery() {
  return useQuery(budgetThresholdsQueryOptions());
}
