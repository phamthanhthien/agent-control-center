import { queryOptions, useQuery } from '@tanstack/react-query';
import { getFlowDefaults } from '@/services/api/flow';
import { speckitKeys } from './query-keys';

export const flowDefaultsQueryOptions = () =>
  queryOptions({
    queryKey: speckitKeys.defaults(),
    queryFn: ({ signal }) => getFlowDefaults(signal),
    meta: { ignoreError: true },
  });

export function useFlowDefaultsQuery() {
  return useQuery(flowDefaultsQueryOptions());
}
