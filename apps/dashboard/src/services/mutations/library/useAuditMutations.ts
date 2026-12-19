import { useMutation, useQueryClient } from '@tanstack/react-query';
import { postAuditDismiss, postAuditOnDemand, postAuditRun, postAuditShorten } from '@/services/api/library';
import { libraryKeys } from '@/services/queries/library/query-keys';
import { overviewKeys } from '@/services/queries/overview/query-keys';

/*
 * Writes of the rules audit view. The view shows the server's reason inline, so none of these reports to the global toast.
 * Whatever the outcome, the stored findings are read again.
 */

/** Run the audit of a workspace (or the global one), for all rules or one, and store the findings. */
export function useRunAuditMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ workspace, rule, resolve }: { workspace: string | null; rule?: string; resolve?: boolean }) => postAuditRun(workspace, rule, resolve),
    meta: { ignoreError: true },
    onSettled: () => queryClient.invalidateQueries({ queryKey: libraryKeys.all }),
  });
}

export function useDismissFindingMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ statementId, workspace }: { statementId: string; workspace: string | null }) => postAuditDismiss(statementId, workspace),
    meta: { ignoreError: true },
    onSettled: () => queryClient.invalidateQueries({ queryKey: libraryKeys.all }),
  });
}

/** Load a rule on demand in a workspace. It runs a sync, so the Overview (rules per repo) and the budget are read again too. */
export function useOnDemandMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ rule, workspace }: { rule: string; workspace: string }) => postAuditOnDemand(rule, workspace),
    meta: { ignoreError: true },
    onSettled: () => Promise.all([queryClient.invalidateQueries({ queryKey: libraryKeys.all }), queryClient.invalidateQueries({ queryKey: overviewKeys.all })]),
  });
}

/** Preview the cut of a statement out of a project rule, or apply it. A preview writes nothing, so nothing is refreshed. */
export function useShortenMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { rule: string; statementId: string; workspace: string; apply: boolean }) => postAuditShorten(input),
    meta: { ignoreError: true },
    onSettled: (_data, _error, input) => (input.apply ? queryClient.invalidateQueries({ queryKey: libraryKeys.all }) : undefined),
  });
}
