import { queryOptions, useQuery } from '@tanstack/react-query';
import { getSearch } from '@/services/api/shell';
import { shellKeys } from './query-keys';

export const searchQueryOptions = () =>
  queryOptions({
    queryKey: shellKeys.search(),
    queryFn: ({ signal }) => getSearch(signal),
    staleTime: 60_000,
    meta: { ignoreError: true },
  });

/** Command palette entries. Read once per minute at most; the palette works with pages only until they arrive. */
export function useSearchQuery() {
  return useQuery(searchQueryOptions());
}
