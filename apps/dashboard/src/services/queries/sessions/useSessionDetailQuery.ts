import { queryOptions, useQuery } from '@tanstack/react-query';
import { getSessionDetail } from '@/services/api/sessions';
import { sessionsKeys } from './query-keys';

export const sessionDetailQueryOptions = (id: string) =>
  queryOptions({
    queryKey: sessionsKeys.detail(id),
    queryFn: ({ signal }) => getSessionDetail(id, signal),
    meta: { ignoreError: true },
  });

/** One session for the detail page: header, turns with timeline rows and content, files and debug events. */
export function useSessionDetailQuery(id: string) {
  return useQuery(sessionDetailQueryOptions(id));
}
