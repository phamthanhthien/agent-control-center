import { useMutation, useQueryClient } from '@tanstack/react-query';
import { postSwitches } from '@/services/api/library';
import { libraryKeys } from '@/services/queries/library/query-keys';
import { overviewKeys } from '@/services/queries/overview/query-keys';

/**
 * Apply a staged batch of rule and skill switches. The server validates all of it, writes it in one transaction
 * and syncs the workspaces it touched. Afterwards every Library read, the Overview (rules per repo) and the rule or
 * skill pages are refetched.
 */
export function useApplySwitchesMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: postSwitches,
    // The page shows the server's reason next to the staged changes.
    meta: { ignoreError: true },
    onSettled: () => Promise.all([queryClient.invalidateQueries({ queryKey: libraryKeys.all }), queryClient.invalidateQueries({ queryKey: overviewKeys.all })]),
  });
}
