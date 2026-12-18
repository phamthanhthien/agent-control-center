import { useMutation, useQueryClient } from '@tanstack/react-query';
import { deleteAcpSessions } from '@/services/api/acp';
import { acpKeys } from '@/services/queries/acp/query-keys';

/** Delete ended sessions. Live ones and ones that keep a worktree come back as `refused`. */
export function useDeleteSessionsMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ ids, withChildren }: { ids: string[]; withChildren: boolean }) => deleteAcpSessions(ids, withChildren),
    meta: { ignoreError: true },
    onSettled: () => queryClient.invalidateQueries({ queryKey: acpKeys.page() }),
  });
}
