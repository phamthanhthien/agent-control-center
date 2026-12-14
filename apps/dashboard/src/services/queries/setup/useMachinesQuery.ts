import { queryOptions, useQuery } from '@tanstack/react-query';
import { getMachines } from '@/services/api/setup';
import { setupKeys } from './query-keys';

export const machinesQueryOptions = () =>
  queryOptions({
    queryKey: setupKeys.machines(),
    queryFn: ({ signal }) => getMachines(signal),
    meta: { ignoreError: true },
  });

export function useMachinesQuery() {
  return useQuery(machinesQueryOptions());
}
