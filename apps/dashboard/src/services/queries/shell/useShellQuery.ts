import { queryOptions, useQuery } from '@tanstack/react-query';
import { getShell } from '@/services/api/shell';
import { shellKeys } from './query-keys';

export const shellQueryOptions = () =>
  queryOptions({
    queryKey: shellKeys.report(),
    queryFn: ({ signal }) => getShell(signal),
    staleTime: 60_000,
    meta: { ignoreError: true },
  });

export function useShellQuery() {
  return useQuery(shellQueryOptions());
}
