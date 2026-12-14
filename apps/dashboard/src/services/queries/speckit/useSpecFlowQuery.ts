import { queryOptions, useQuery } from '@tanstack/react-query';
import { getSpecFlow } from '@/services/api/flow';
import { speckitKeys } from './query-keys';

/** The flow of one spec: its steps, hooks, switches and agents. A 404 means the workspace or the spec folder is unknown. */
export const specFlowQueryOptions = (workspace: string, feature: string) =>
  queryOptions({
    queryKey: speckitKeys.spec(workspace, feature),
    queryFn: ({ signal }) => getSpecFlow(workspace, feature, signal),
    meta: { ignoreError: true },
    retry: false,
  });

export function useSpecFlowQuery(workspace: string, feature: string) {
  return useQuery(specFlowQueryOptions(workspace, feature));
}
