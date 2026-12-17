import { queryOptions, useQuery } from '@tanstack/react-query';
import { getTools } from '@/services/api/library';
import { libraryKeys } from './query-keys';

export const toolsQueryOptions = () =>
  queryOptions({
    queryKey: libraryKeys.tools(),
    queryFn: ({ signal }) => getTools(signal),
    meta: { ignoreError: true },
  });

export function useToolsQuery() {
  return useQuery(toolsQueryOptions());
}
