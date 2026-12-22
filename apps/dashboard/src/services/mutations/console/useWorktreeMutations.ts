import { useMutation, useQueryClient } from '@tanstack/react-query';
import { consoleApi, consoleResult } from '@/services/api/console';
import { acpKeys } from '@/services/queries/acp/query-keys';
import { consoleKeys } from '@/services/queries/console/useChildrenQuery';

/** After a worktree action the list (branch, worktree flag) and the worktree read are stale. */
function useRefreshAfter() {
  const queryClient = useQueryClient();
  return () => Promise.all([queryClient.invalidateQueries({ queryKey: acpKeys.page() }), queryClient.invalidateQueries({ queryKey: consoleKeys.all })]);
}

/** Keep or merge the worktree of an ended session. */
export function useWorktreeActionMutation() {
  const refresh = useRefreshAfter();
  return useMutation({
    mutationFn: ({ sessionId, action }: { sessionId: string; action: 'keep' | 'merge' }) => consoleResult(consoleApi().worktreeAction(sessionId, action)),
    meta: { ignoreError: true },
    onSettled: refresh,
  });
}

/** Remove the worktree folder. Refused on uncommitted changes unless `discardChanges`; the branch goes only with `deleteBranch`. */
export function useDiscardWorktreeMutation() {
  const refresh = useRefreshAfter();
  return useMutation({
    mutationFn: ({ sessionId, ...options }: { sessionId: string; discardChanges?: boolean; deleteBranch?: boolean }) =>
      consoleResult(consoleApi().discardWorktree(sessionId, options)),
    meta: { ignoreError: true },
    onSettled: refresh,
  });
}
