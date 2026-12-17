import { useQuery } from '@tanstack/react-query';
import { getSessionsStamp } from '@/services/api/sessions';
import { sessionsKeys } from './query-keys';

/** Poll interval of the live stamp while the tab is visible (same cadence as the legacy live poller). */
export const STAMP_POLL_MS = 3000;

/** The sessions table digest, polled while the page is visible. A change means the list is out of date. */
export function useSessionsStampQuery(enabled = true) {
  return useQuery({
    queryKey: sessionsKeys.stamp(),
    queryFn: ({ signal }) => getSessionsStamp(signal),
    enabled,
    refetchInterval: STAMP_POLL_MS,
    refetchIntervalInBackground: false,
    staleTime: 0,
    meta: { ignoreError: true },
  });
}
