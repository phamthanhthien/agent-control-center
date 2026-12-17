import { useMutation, useQueryClient } from '@tanstack/react-query';
import { buildArchify } from '@/services/api/flow';
import { archifyKeys } from '@/services/queries/archify/query-keys';

/** Build the diagrams of one workspace, or all. The page shows the one-line answer; the list is read again either way. */
export function useBuildArchifyMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (workspaceId?: string) => buildArchify(workspaceId),
    meta: { ignoreError: true },
    onSettled: () => queryClient.invalidateQueries({ queryKey: archifyKeys.all }),
  });
}
