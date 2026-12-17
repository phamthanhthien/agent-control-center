import { queryOptions, useQuery } from '@tanstack/react-query';
import { getTargets } from '@/services/api/integrations';
import { integrationsKeys } from './query-keys';

export const targetsQueryOptions = () =>
  queryOptions({
    queryKey: integrationsKeys.targets(),
    queryFn: ({ signal }) => getTargets(signal),
    meta: { ignoreError: true },
  });

export function useTargetsQuery() {
  return useQuery(targetsQueryOptions());
}
