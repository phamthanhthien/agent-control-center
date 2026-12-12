import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { AcpDecision } from '@acc/server-client/browser';
import { answerAcpPermission } from '@/services/api/acp';
import { acpKeys } from '@/services/queries/acp/query-keys';

/** Answer an approval card. The stream shows the answered card; the state and badge are read again at once. */
export function useAnswerPermissionMutation(sessionId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: AcpDecision }) => answerAcpPermission(id, decision),
    meta: { ignoreError: true },
    onSettled: () =>
      Promise.all([queryClient.invalidateQueries({ queryKey: acpKeys.state(sessionId) }), queryClient.invalidateQueries({ queryKey: acpKeys.approvals() })]),
  });
}
