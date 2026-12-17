import { queryOptions, useQuery } from '@tanstack/react-query';
import { getAgentModels } from '@/services/api/acp';
import { acpKeys } from './query-keys';

/** The models an agent offers. The server keeps the answer 24 hours; the refresh button refetches with `refresh=1`. */
export const agentModelsQueryOptions = (agent: string) =>
  queryOptions({
    queryKey: acpKeys.models(agent),
    queryFn: ({ signal }) => getAgentModels(agent, false, signal),
    staleTime: 60 * 60_000,
    meta: { ignoreError: true },
  });

export function useAgentModelsQuery(agent: string | null) {
  return useQuery({ ...agentModelsQueryOptions(agent ?? ''), enabled: Boolean(agent) });
}
