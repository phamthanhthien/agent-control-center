import { keepPreviousData, queryOptions, useQuery } from '@tanstack/react-query';
import type { MemoryQuery } from '@acc/server-client/browser';
import { getMemoryList } from '@/services/api/memory';
import { memoryKeys } from './query-keys';

export const memoryListQueryOptions = (query: MemoryQuery) =>
  queryOptions({
    queryKey: memoryKeys.list(query),
    queryFn: ({ signal }) => getMemoryList(query, signal),
    // Keep the old page on screen while the next filter or page loads.
    placeholderData: keepPreviousData,
    meta: { ignoreError: true },
  });

export function useMemoryListQuery(query: MemoryQuery) {
  return useQuery(memoryListQueryOptions(query));
}
