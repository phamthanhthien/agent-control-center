import { keepPreviousData, queryOptions, useQuery } from '@tanstack/react-query';
import type { SessionsQuery } from '@acc/server-client/browser';
import { getSessionsPage } from '@/services/api/sessions';
import { sessionsKeys } from './query-keys';

export const sessionsQueryOptions = (query: SessionsQuery) =>
  queryOptions({
    queryKey: sessionsKeys.list(query),
    queryFn: ({ signal }) => getSessionsPage(query, signal),
    // Keep the old page on screen while the next filter or page loads.
    placeholderData: keepPreviousData,
    meta: { ignoreError: true },
  });

export function useSessionsQuery(query: SessionsQuery) {
  return useQuery(sessionsQueryOptions(query));
}
