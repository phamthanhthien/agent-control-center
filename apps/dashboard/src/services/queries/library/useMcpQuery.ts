import { queryOptions, useQuery } from '@tanstack/react-query';
import { getMcp } from '@/services/api/library';
import { libraryKeys } from './query-keys';

export const mcpQueryOptions = () =>
  queryOptions({
    queryKey: libraryKeys.mcp(),
    queryFn: ({ signal }) => getMcp(signal),
    meta: { ignoreError: true },
  });

export function useMcpQuery() {
  return useQuery(mcpQueryOptions());
}
