import { queryOptions, useQuery } from '@tanstack/react-query';
import { getRepoMemory } from '@/services/api/memory';
import { memoryKeys } from './query-keys';

export const repoMemoryQueryOptions = (id: string) =>
  queryOptions({
    queryKey: memoryKeys.repo(id),
    queryFn: ({ signal }) => getRepoMemory(id, signal),
    meta: { ignoreError: true },
  });

/** `enabled` keeps the read for when the data is needed (the Memory tab of a workspace). */
export function useRepoMemoryQuery(id: string, enabled = true) {
  return useQuery({ ...repoMemoryQueryOptions(id), enabled });
}
