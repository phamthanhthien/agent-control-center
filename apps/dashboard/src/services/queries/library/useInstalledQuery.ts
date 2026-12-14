import { queryOptions, useQuery } from '@tanstack/react-query';
import { getInstalled } from '@/services/api/library';
import { libraryKeys } from './query-keys';

export const installedQueryOptions = () =>
  queryOptions({
    queryKey: libraryKeys.installed(),
    queryFn: ({ signal }) => getInstalled(signal),
    meta: { ignoreError: true },
  });

export function useInstalledQuery() {
  return useQuery(installedQueryOptions());
}
