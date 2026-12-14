import { queryOptions, useQuery } from '@tanstack/react-query';
import { getArchify } from '@/services/api/flow';
import { archifyKeys } from './query-keys';

export const archifyQueryOptions = () =>
  queryOptions({
    queryKey: archifyKeys.page(),
    queryFn: ({ signal }) => getArchify(signal),
    meta: { ignoreError: true },
  });

export function useArchifyQuery() {
  return useQuery(archifyQueryOptions());
}
