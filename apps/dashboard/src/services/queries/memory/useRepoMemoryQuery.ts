import { queryOptions, useQuery } from '@tanstack/react-query';
import { getRepoMemory } from '@/services/api/memory';
import { memoryKeys } from './query-keys';

export const repoMemoryQueryOptions = (id: string) =>
  queryOptions({
    queryKey: memoryKeys.repo(id),
    queryFn: ({ signal }) => getRepoMemory(id, signal),
    meta: { ignoreError: true },
  });

export function useRepoMemoryQuery(id: string) {
  return useQuery(repoMemoryQueryOptions(id));
}
