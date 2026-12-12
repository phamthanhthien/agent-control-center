import { queryOptions, useQuery } from '@tanstack/react-query';
import { getMemoryItem } from '@/services/api/memory';
import { memoryKeys } from './query-keys';

export const memoryItemQueryOptions = (id: string) =>
  queryOptions({
    queryKey: memoryKeys.item(id),
    queryFn: ({ signal }) => getMemoryItem(id, signal),
    meta: { ignoreError: true },
  });

export function useMemoryItemQuery(id: string) {
  return useQuery(memoryItemQueryOptions(id));
}
