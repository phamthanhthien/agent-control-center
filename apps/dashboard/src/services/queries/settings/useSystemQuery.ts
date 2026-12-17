import { queryOptions, useQuery } from '@tanstack/react-query';
import { getSystem } from '@/services/api/settings';
import { settingsKeys } from './query-keys';

export const systemQueryOptions = () =>
  queryOptions({
    queryKey: settingsKeys.system(),
    queryFn: ({ signal }) => getSystem(signal),
  });

/** Facts of Settings > Paths & database and About. Shared by both pages, so switching tabs does not refetch. */
export function useSystemQuery() {
  return useQuery(systemQueryOptions());
}
