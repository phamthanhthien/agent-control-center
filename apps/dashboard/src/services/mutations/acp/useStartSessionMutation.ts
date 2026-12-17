import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { AcpStartInput } from '@acc/server-client/browser';
import { startAcpSession } from '@/services/api/acp';
import { acpKeys } from '@/services/queries/acp/query-keys';

/** Start a session. A refused start is `{ ok: false, message }`, which the form shows; the list is read again either way. */
export function useStartSessionMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: AcpStartInput) => startAcpSession(input),
    meta: { ignoreError: true },
    onSettled: () => queryClient.invalidateQueries({ queryKey: acpKeys.page() }),
  });
}
