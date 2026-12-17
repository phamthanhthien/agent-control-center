import type { PrivacyData } from '@acc/server-client/browser';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { postContentSwitch, postTelemetrySwitch } from '@/services/api/settings';
import { settingsKeys } from '@/services/queries/settings/query-keys';

/** Show the new switch state at once; on failure put the old data back (the shell toasts the error), then refetch. */
function useOptimisticPrivacy<TVars>(write: (vars: TVars) => Promise<void>, patch: (data: PrivacyData, vars: TVars) => PrivacyData) {
  const queryClient = useQueryClient();
  const key = settingsKeys.privacy();
  return useMutation({
    mutationFn: write,
    onMutate: async (vars: TVars) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<PrivacyData>(key);
      if (previous) queryClient.setQueryData<PrivacyData>(key, patch(previous, vars));
      return { previous };
    },
    onError: (_error, _vars, context) => {
      if (context?.previous) queryClient.setQueryData(key, context.previous);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
  });
}

/** Session-content switch of one workspace. */
export function useContentSwitchMutation() {
  return useOptimisticPrivacy(
    ({ workspaceId, on }: { workspaceId: string; on: boolean }) => postContentSwitch(workspaceId, on),
    (data, { workspaceId, on }) => ({ ...data, content: data.content.map((row) => (row.workspace === workspaceId ? { ...row, on } : row)) })
  );
}

/** The machine telemetry switch. */
export function useTelemetrySwitchMutation() {
  return useOptimisticPrivacy(
    ({ on }: { on: boolean }) => postTelemetrySwitch(on),
    (data, { on }) => ({ ...data, telemetry: on })
  );
}
