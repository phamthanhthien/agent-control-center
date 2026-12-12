import { useMutation, useQueryClient } from '@tanstack/react-query';
import { getAgentModels } from '@/services/api/acp';
import { acpKeys } from '@/services/queries/acp/query-keys';

/** Ask the agent for its models again (skips the server's 24 hour cache) and keep the answer in the query cache. */
export function useRefreshModelsMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (agent: string) => getAgentModels(agent, true),
    meta: { ignoreError: true },
    onSuccess: (answer, agent) => queryClient.setQueryData(acpKeys.models(agent), answer),
  });
}
