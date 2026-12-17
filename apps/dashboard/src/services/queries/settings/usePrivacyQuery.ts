import { queryOptions, useQuery } from '@tanstack/react-query';
import { getPrivacy } from '@/services/api/settings';
import { settingsKeys } from './query-keys';

export const privacyQueryOptions = () =>
  queryOptions({
    queryKey: settingsKeys.privacy(),
    queryFn: ({ signal }) => getPrivacy(signal),
    meta: { ignoreError: true },
  });

export function usePrivacyQuery() {
  return useQuery(privacyQueryOptions());
}
