import { queryOptions, useQuery } from '@tanstack/react-query';
import { getAcpRepo } from '@/services/api/acp';
import { acpKeys } from './query-keys';

/** Branch, changes and worktrees of the repository chosen in the new-session form. */
export const acpRepoQueryOptions = (id: string) =>
  queryOptions({
    queryKey: acpKeys.repo(id),
    queryFn: ({ signal }) => getAcpRepo(id, signal),
    staleTime: 5_000,
    meta: { ignoreError: true },
  });

export function useAcpRepoQuery(id: string | null) {
  return useQuery({ ...acpRepoQueryOptions(id ?? ''), enabled: Boolean(id) });
}
