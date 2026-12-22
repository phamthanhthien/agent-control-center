import { useMutation, useQueryClient } from '@tanstack/react-query';
import { deleteBudgetLimits, putBudgetLimits, type BudgetLimits } from '@/services/api/writes';
import { budgetKeys } from '@/services/queries/budget/query-keys';

/** Save the four context budget limits; every budget read (the limits, the bars of each workspace) is refetched. */
export function useSaveBudgetLimitsMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (limits: BudgetLimits) => putBudgetLimits(limits),
    // The page shows the reason next to the buttons.
    meta: { ignoreError: true },
    onSettled: () => queryClient.invalidateQueries({ queryKey: budgetKeys.all }),
  });
}

/** Put the limits back to the defaults. */
export function useResetBudgetLimitsMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => deleteBudgetLimits(),
    meta: { ignoreError: true },
    onSettled: () => queryClient.invalidateQueries({ queryKey: budgetKeys.all }),
  });
}
