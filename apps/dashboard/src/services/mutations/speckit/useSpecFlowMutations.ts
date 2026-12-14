import type { FlowActionResult } from '@acc/server-client/browser';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { postSpecAgent, postSpecReset, postSpecSwitch } from '@/services/api/flow';
import { speckitKeys } from '@/services/queries/speckit/query-keys';

/** The three writes of one spec screen. The spec and the Spec Kit overview (its progress and agent) are read again either way. */
function useSpecWrite<TVars>(workspace: string, feature: string, write: (vars: TVars) => Promise<FlowActionResult>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: write,
    // The screen shows the one-line reason of a refused write.
    meta: { ignoreError: true },
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: speckitKeys.spec(workspace, feature) }),
        queryClient.invalidateQueries({ queryKey: speckitKeys.overview() }),
      ]),
  });
}

export function useSpecSwitchMutation(workspace: string, feature: string) {
  return useSpecWrite(workspace, feature, ({ nodeKey, enabled }: { nodeKey: string; enabled: boolean }) =>
    postSpecSwitch(workspace, feature, nodeKey, enabled)
  );
}

export function useSpecResetMutation(workspace: string, feature: string) {
  return useSpecWrite(workspace, feature, ({ nodeKey }: { nodeKey: string }) => postSpecReset(workspace, feature, nodeKey));
}

export function useSpecAgentMutation(workspace: string, feature: string) {
  return useSpecWrite(workspace, feature, ({ nodeKey, agent }: { nodeKey: string; agent: string | null }) => postSpecAgent(workspace, feature, nodeKey, agent));
}
