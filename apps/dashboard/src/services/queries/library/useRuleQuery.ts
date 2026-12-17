import { queryOptions, useQuery } from '@tanstack/react-query';
import { getRuleDetail } from '@/services/api/library';
import { libraryKeys } from './query-keys';

export const ruleQueryOptions = (id: string) =>
  queryOptions({
    queryKey: libraryKeys.rule(id),
    queryFn: ({ signal }) => getRuleDetail(id, signal),
    meta: { ignoreError: true },
  });

export function useRuleQuery(id: string) {
  return useQuery(ruleQueryOptions(id));
}
