import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ingestOnce } from '@/services/api/ingest';
import { overviewKeys } from '@/services/queries/overview/query-keys';
import { sessionsKeys } from '@/services/queries/sessions/query-keys';

/**
 * "Refresh": ask the server for one spool pass, then refetch what new hook events change (the Sessions lists, the
 * stamp and the Overview). Hook health and the shell are left alone.
 */
export function useIngestOnceMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ingestOnce,
    // A server that does not own ingest answers 503; the refetch below still runs, so this is not an error to show.
    meta: { ignoreError: true },
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: sessionsKeys.lists() }),
        queryClient.invalidateQueries({ queryKey: sessionsKeys.stamp() }),
        queryClient.invalidateQueries({ queryKey: overviewKeys.all }),
      ]),
  });
}
