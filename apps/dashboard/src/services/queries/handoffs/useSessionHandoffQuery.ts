import { queryOptions, useQuery } from '@tanstack/react-query';
import { getSessionHandoff } from '@/services/api/handoffs';
import { handoffsKeys } from './query-keys';

export const sessionHandoffQueryOptions = (workspace: string, session: string) =>
  queryOptions({
    queryKey: handoffsKeys.session(workspace, session),
    queryFn: ({ signal }) => getSessionHandoff(workspace, session, signal),
    meta: { ignoreError: true },
  });

/** The card of the thread a session belongs to; read when the row is opened (`enabled`). */
export function useSessionHandoffQuery(workspace: string, session: string, enabled = true) {
  return useQuery({ ...sessionHandoffQueryOptions(workspace, session), enabled });
}
