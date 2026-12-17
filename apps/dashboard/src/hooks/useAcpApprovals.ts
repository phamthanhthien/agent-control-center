import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { acpLive } from '@/services/live/acp-live-client';
import { acpKeys } from '@/services/queries/acp/query-keys';
import { useAcpApprovalsQuery } from '@/services/queries/acp/useAcpApprovalsQuery';

/** Pending approval cards over every ACP session, kept current by the tab's ACP stream. `enabled` is the shell's `acp` flag. */
export function useAcpApprovals(enabled: boolean) {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!enabled) return;
    return acpLive.subscribe({ session: null, approvals: (data) => queryClient.setQueryData(acpKeys.approvals(), data) });
  }, [enabled, queryClient]);
  return useAcpApprovalsQuery(enabled).data ?? null;
}
