import { queryOptions, useQuery } from '@tanstack/react-query';
import { getHomes } from '@/services/api/homes';
import { getWorkspaceHome } from '@/services/api/writes';
import { homesKeys } from './query-keys';

export const homesQueryOptions = () =>
  queryOptions({
    queryKey: homesKeys.list(),
    queryFn: ({ signal }) => getHomes(signal),
    meta: { ignoreError: true },
  });

export function useHomesQuery() {
  return useQuery(homesQueryOptions());
}

/** The home a workspace matched. Optional on its page: a failure shows no Home line instead of an error toast. */
export const workspaceHomeQueryOptions = (id: string) =>
  queryOptions({
    queryKey: homesKeys.workspace(id),
    queryFn: () => getWorkspaceHome(id),
    meta: { ignoreError: true },
    retry: false,
  });

export function useWorkspaceHomeQuery(id: string) {
  return useQuery(workspaceHomeQueryOptions(id));
}
