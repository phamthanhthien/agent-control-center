import { queryOptions, useQuery } from '@tanstack/react-query';
import { getThreads } from '@/services/api/handoffs';
import { handoffsKeys } from './query-keys';

export const threadsQueryOptions = () =>
  queryOptions({
    queryKey: handoffsKeys.threads(),
    queryFn: ({ signal }) => getThreads(signal),
    meta: { ignoreError: true },
  });

export function useThreadsQuery() {
  return useQuery(threadsQueryOptions());
}
