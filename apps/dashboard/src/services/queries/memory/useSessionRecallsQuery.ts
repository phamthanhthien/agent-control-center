import { queryOptions, useQuery } from '@tanstack/react-query';
import { getSessionRecalls } from '@/services/api/memory';
import { memoryKeys } from './query-keys';

export const sessionRecallsQueryOptions = (sessionId: string) =>
  queryOptions({
    queryKey: memoryKeys.recalls(sessionId),
    queryFn: ({ signal }) => getSessionRecalls(sessionId, signal),
    meta: { ignoreError: true },
  });

export function useSessionRecallsQuery(sessionId: string) {
  return useQuery(sessionRecallsQueryOptions(sessionId));
}
