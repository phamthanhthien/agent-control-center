import { queryOptions, useQuery } from '@tanstack/react-query';
import { getAcpPage } from '@/services/api/acp';
import { acpKeys } from './query-keys';

export const acpPageQueryOptions = () =>
  queryOptions({
    queryKey: acpKeys.page(),
    queryFn: ({ signal }) => getAcpPage(signal),
    // The list changes when sessions start or end; the stream invalidates it then, and a slow poll catches other processes.
    staleTime: 10_000,
    refetchInterval: 30_000,
    meta: { ignoreError: true },
  });

export function useAcpPageQuery() {
  return useQuery(acpPageQueryOptions());
}
