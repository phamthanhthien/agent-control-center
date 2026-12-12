import { queryOptions, useQuery } from '@tanstack/react-query';
import { getSpeckit } from '@/services/api/integrations';
import { speckitKeys } from './query-keys';

export const speckitQueryOptions = () =>
  queryOptions({
    queryKey: speckitKeys.overview(),
    queryFn: ({ signal }) => getSpeckit(signal),
    meta: { ignoreError: true },
  });

/** `enabled` keeps the read for when the data is needed (a workspace tab). */
export function useSpeckitQuery(enabled = true) {
  return useQuery({ ...speckitQueryOptions(), enabled });
}
