import { useMutation, useQueryClient } from '@tanstack/react-query';
import { postOnboardingInit } from '@/services/api/setup';

/** `acc init` from the wizard. The page shows a failure inline, so the global error toast is off. */
export function useOnboardingInitMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: postOnboardingInit,
    // A new machine and database change what every page reads (shell, machines, workspaces, health).
    onSuccess: () => queryClient.invalidateQueries(),
    meta: { ignoreError: true },
  });
}
