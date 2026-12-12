import { queryOptions, useQuery } from '@tanstack/react-query';
import { getDocs } from '@/services/api/docs';
import { docsKeys } from './query-keys';

export const docsQueryOptions = () =>
  queryOptions({
    queryKey: docsKeys.files(),
    queryFn: ({ signal }) => getDocs(signal),
    // The files change when the repo is updated, not while the dashboard is open.
    staleTime: 5 * 60_000,
  });

/** The markdown of every docs page. The pages parse it on the client, per language. */
export function useDocsQuery() {
  return useQuery(docsQueryOptions());
}
