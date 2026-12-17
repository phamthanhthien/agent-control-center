import { queryOptions, useQuery } from '@tanstack/react-query';
import { getRepoHandoff } from '@/services/api/handoffs';
import { handoffsKeys } from './query-keys';

export const repoHandoffQueryOptions = (id: string) =>
  queryOptions({
    queryKey: handoffsKeys.repo(id),
    queryFn: ({ signal }) => getRepoHandoff(id, signal),
    meta: { ignoreError: true },
  });

export function useRepoHandoffQuery(id: string) {
  return useQuery(repoHandoffQueryOptions(id));
}
