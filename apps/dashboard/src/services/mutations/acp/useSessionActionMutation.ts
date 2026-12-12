import { useMutation, useQueryClient } from '@tanstack/react-query';
import { runAcpSessionAction, type AcpSessionAction } from '@/services/api/acp';
import { acpKeys } from '@/services/queries/acp/query-keys';

/** Cancel the turn, stop the session or resume it. Stop and resume change the list (hosted, resumable), so it is read again. */
export function useSessionActionMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action }: { id: string; action: AcpSessionAction }) => runAcpSessionAction(id, action),
    meta: { ignoreError: true },
    onSettled: (_result, _error, { id, action }) =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: acpKeys.state(id) }),
        action === 'cancel' ? undefined : queryClient.invalidateQueries({ queryKey: acpKeys.page() }),
      ]),
  });
}
