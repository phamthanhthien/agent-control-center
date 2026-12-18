import { useMutation, useQueryClient } from '@tanstack/react-query';
import { archiveAcpSessions } from '@/services/api/acp';
import { acpKeys } from '@/services/queries/acp/query-keys';

/** Hide sessions from the Agents list (`archive`) or bring them back (`unarchive`). */
export function useArchiveSessionsMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ op, ids }: { op: 'archive' | 'unarchive'; ids: string[] }) => archiveAcpSessions(op, ids),
    meta: { ignoreError: true },
    onSettled: () => queryClient.invalidateQueries({ queryKey: acpKeys.page() }),
  });
}
