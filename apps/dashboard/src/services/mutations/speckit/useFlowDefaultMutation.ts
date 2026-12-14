import type { FlowDefaults } from '@acc/server-client/browser';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { postFlowDefault } from '@/services/api/flow';
import { speckitKeys } from '@/services/queries/speckit/query-keys';

/**
 * Change ACC's default for one core step. The switch moves at once; a refused change puts the old value back and the page shows
 * the server's one-line reason. Every spec follows the new default unless it has its own choice, so their reads are stale too.
 */
export function useFlowDefaultMutation() {
  const queryClient = useQueryClient();
  const key = speckitKeys.defaults();
  return useMutation({
    mutationFn: ({ step, enabled }: { step: string; enabled: boolean }) => postFlowDefault(step, enabled),
    meta: { ignoreError: true },
    onMutate: async ({ step, enabled }) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<FlowDefaults>(key);
      if (previous)
        queryClient.setQueryData<FlowDefaults>(key, { rows: previous.rows.map((row) => (row.step === step ? { ...row, enabled, stored: true } : row)) });
      return { previous };
    },
    onSuccess: (result, _vars, context) => {
      if (!result.ok && context?.previous) queryClient.setQueryData(key, context.previous);
    },
    onError: (_error, _vars, context) => {
      if (context?.previous) queryClient.setQueryData(key, context.previous);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: speckitKeys.all }),
  });
}
