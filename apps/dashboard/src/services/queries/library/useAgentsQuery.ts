import { queryOptions, useQuery } from '@tanstack/react-query';
import { getAgents } from '@/services/api/library';
import { libraryKeys } from './query-keys';

export const agentsQueryOptions = () =>
  queryOptions({
    queryKey: libraryKeys.agents(),
    queryFn: ({ signal }) => getAgents(signal),
    meta: { ignoreError: true },
  });

export function useAgentsQuery() {
  return useQuery(agentsQueryOptions());
}
