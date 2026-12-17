import { queryOptions, useQuery } from '@tanstack/react-query';
import { getHandoffSwitches } from '@/services/api/handoffs';
import { handoffsKeys } from './query-keys';

export const handoffSwitchesQueryOptions = () =>
  queryOptions({
    queryKey: handoffsKeys.switches(),
    queryFn: ({ signal }) => getHandoffSwitches(signal),
    meta: { ignoreError: true },
  });

export function useHandoffSwitchesQuery() {
  return useQuery(handoffSwitchesQueryOptions());
}
