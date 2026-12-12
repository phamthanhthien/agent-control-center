import { queryOptions, useQuery } from '@tanstack/react-query';
import { getMcp } from '@/services/api/integrations';
import { integrationsKeys } from './query-keys';

export const mcpQueryOptions = () =>
  queryOptions({
    queryKey: integrationsKeys.mcp(),
    queryFn: ({ signal }) => getMcp(signal),
    meta: { ignoreError: true },
  });

export function useMcpQuery() {
  return useQuery(mcpQueryOptions());
}
