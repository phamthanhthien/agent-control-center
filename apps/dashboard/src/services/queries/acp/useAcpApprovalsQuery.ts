import { queryOptions, useQuery } from '@tanstack/react-query';
import { getAcpApprovals } from '@/services/api/acp';
import { acpKeys } from './query-keys';

/** Pending cards for the sidebar badge. The ACP stream writes every change into this entry. */
export const acpApprovalsQueryOptions = () =>
  queryOptions({
    queryKey: acpKeys.approvals(),
    queryFn: ({ signal }) => getAcpApprovals(signal),
    staleTime: Infinity,
    meta: { ignoreError: true },
  });

export function useAcpApprovalsQuery(enabled: boolean) {
  return useQuery({ ...acpApprovalsQueryOptions(), enabled });
}
