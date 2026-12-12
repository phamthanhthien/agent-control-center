import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { LiveState } from '@/components/common/LiveBadge';
import { sessionsKeys } from '@/services/queries/sessions/query-keys';
import { useSessionsStampQuery } from '@/services/queries/sessions/useSessionsStampQuery';

/**
 * New sessions and status changes show up without a reload while the tab is visible: the table digest is polled, and
 * when it differs from the one the list was read with, the lists are refetched.
 */
export function useLiveSessions(listStamp: string | undefined): LiveState {
  const queryClient = useQueryClient();
  const stamp = useSessionsStampQuery(listStamp !== undefined);
  const latest = stamp.data?.stamp;
  useEffect(() => {
    if (latest && listStamp && latest !== listStamp) void queryClient.invalidateQueries({ queryKey: sessionsKeys.lists() });
  }, [latest, listStamp, queryClient]);
  if (listStamp === undefined) return 'off';
  return stamp.isError ? 'reconnecting' : 'live';
}
