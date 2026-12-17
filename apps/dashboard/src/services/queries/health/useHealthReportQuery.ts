import { queryOptions, useQuery } from '@tanstack/react-query';
import { getHealthReport } from '@/services/api/health';
import { healthKeys } from './query-keys';

export const healthReportQueryOptions = () =>
  queryOptions({
    queryKey: healthKeys.report(),
    queryFn: ({ signal }) => getHealthReport(signal),
    meta: { ignoreError: true },
  });

export function useHealthReportQuery() {
  return useQuery(healthReportQueryOptions());
}
