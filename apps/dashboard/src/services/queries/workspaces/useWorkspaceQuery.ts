import { queryOptions, useQuery } from '@tanstack/react-query';
import { getWorkspace } from '@/services/api/workspaces';
import { workspacesKeys } from './query-keys';

export const workspaceQueryOptions = (id: string) =>
  queryOptions({
    queryKey: workspacesKeys.detail(id),
    queryFn: ({ signal }) => getWorkspace(id, signal),
    meta: { ignoreError: true },
  });

export function useWorkspaceQuery(id: string) {
  return useQuery(workspaceQueryOptions(id));
}
