import { queryOptions, useQuery } from '@tanstack/react-query';
import { getMemorySettings } from '@/services/api/memory';
import { memoryKeys } from './query-keys';

export const memorySettingsQueryOptions = () =>
  queryOptions({
    queryKey: memoryKeys.settings(),
    queryFn: ({ signal }) => getMemorySettings(signal),
    meta: { ignoreError: true },
  });

export function useMemorySettingsQuery() {
  return useQuery(memorySettingsQueryOptions());
}
