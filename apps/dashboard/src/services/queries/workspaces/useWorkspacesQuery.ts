import { queryOptions, useQuery } from '@tanstack/react-query';
import { getWorkspaces } from '@/services/api/workspaces';
import { workspacesKeys } from './query-keys';

export const workspacesQueryOptions = () =>
  queryOptions({
    queryKey: workspacesKeys.list(),
    queryFn: ({ signal }) => getWorkspaces(signal),
    // The page handles its own error state (server not running, no database yet).
    meta: { ignoreError: true },
  });

export function useWorkspacesQuery() {
  return useQuery(workspacesQueryOptions());
}
