import type { HandoffSwitchesResponse } from '@acc/server-client/browser';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { postSetting, type SettingChange } from '@/services/api/writes';
import { handoffsKeys } from '@/services/queries/handoffs/query-keys';
import { sessionsKeys } from '@/services/queries/sessions/query-keys';

/** The switches as they read after the change, so the page shows it at once. */
function patch(data: HandoffSwitchesResponse, change: SettingChange): HandoffSwitchesResponse {
  if (change.op === 'handoff-summarizer') return { ...data, summarizeTool: change.value === 'inherit' ? 'kiro' : change.value };
  const on = change.value !== 'off';
  if (change.workspaceId === '*') return { ...data, [change.key]: on };
  return { ...data, repos: data.repos.map((repo) => (repo.workspace === change.workspaceId ? { ...repo, [change.key]: on } : repo)) };
}

/**
 * Store a handoff switch (global or per repo) or the summary tool. Shown at once; on failure the old data comes back and
 * the shell toasts the reason. Afterwards the switches, the threads and the sessions are refetched (the server applies a
 * switch to the stored handoffs right away).
 */
export function useHandoffSettingMutation() {
  const queryClient = useQueryClient();
  const key = handoffsKeys.switches();
  return useMutation({
    mutationFn: (change: SettingChange) => postSetting(change),
    onMutate: async (change: SettingChange) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<HandoffSwitchesResponse>(key);
      if (previous) queryClient.setQueryData<HandoffSwitchesResponse>(key, patch(previous, change));
      return { previous };
    },
    onError: (_error, _change, context) => {
      if (context?.previous) queryClient.setQueryData(key, context.previous);
    },
    onSettled: () =>
      Promise.all([queryClient.invalidateQueries({ queryKey: handoffsKeys.all }), queryClient.invalidateQueries({ queryKey: sessionsKeys.all })]),
  });
}
