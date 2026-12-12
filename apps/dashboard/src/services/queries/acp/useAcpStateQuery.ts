import { queryOptions, useQuery } from '@tanstack/react-query';
import { getAcpState } from '@/services/api/acp';
import { acpKeys } from './query-keys';

/** First read of a session's state. After it, the ACP stream keeps the cache entry current (no polling while it is open). */
export const acpStateQueryOptions = (id: string) =>
  queryOptions({
    queryKey: acpKeys.state(id),
    queryFn: ({ signal }) => getAcpState(id, signal),
    staleTime: Infinity,
    meta: { ignoreError: true },
  });

export function useAcpStateQuery(id: string | null) {
  return useQuery({ ...acpStateQueryOptions(id ?? ''), enabled: Boolean(id) });
}
