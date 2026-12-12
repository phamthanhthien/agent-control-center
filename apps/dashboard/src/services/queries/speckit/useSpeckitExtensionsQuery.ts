import { queryOptions, useQuery } from '@tanstack/react-query';
import { getSpeckitExtensions } from '@/services/api/integrations';
import { speckitKeys } from './query-keys';

export const speckitExtensionsQueryOptions = () =>
  queryOptions({
    queryKey: speckitKeys.extensions(),
    queryFn: ({ signal }) => getSpeckitExtensions(signal),
    meta: { ignoreError: true },
  });

export function useSpeckitExtensionsQuery() {
  return useQuery(speckitExtensionsQueryOptions());
}
