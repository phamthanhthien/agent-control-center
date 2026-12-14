import { queryOptions, useQuery } from '@tanstack/react-query';
import { getVersions } from '@/services/api/library';
import { libraryKeys } from './query-keys';

export const versionsQueryOptions = () =>
  queryOptions({
    queryKey: libraryKeys.versions(),
    queryFn: ({ signal }) => getVersions(signal),
    meta: { ignoreError: true },
  });

export function useVersionsQuery() {
  return useQuery(versionsQueryOptions());
}
