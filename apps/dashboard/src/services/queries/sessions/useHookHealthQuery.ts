import { queryOptions, useQuery } from '@tanstack/react-query';
import { getHookHealth } from '@/services/api/sessions';
import { sessionsKeys } from './query-keys';

export const hookHealthQueryOptions = () =>
  queryOptions({
    queryKey: sessionsKeys.hookHealth(),
    queryFn: ({ signal }) => getHookHealth(signal),
    // `acc hooks status` reads files on disk; it changes rarely.
    staleTime: 60_000,
    meta: { ignoreError: true },
  });

export function useHookHealthQuery() {
  return useQuery(hookHealthQueryOptions());
}
