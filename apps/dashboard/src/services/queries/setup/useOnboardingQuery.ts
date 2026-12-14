import { queryOptions, useQuery } from '@tanstack/react-query';
import { getOnboarding } from '@/services/api/setup';
import { setupKeys } from './query-keys';

export const onboardingQueryOptions = () =>
  queryOptions({
    queryKey: setupKeys.onboarding(),
    queryFn: ({ signal }) => getOnboarding(signal),
    // The wizard keeps its own form state; a refetch on focus would only re-run the tool detection.
    refetchOnWindowFocus: false,
    meta: { ignoreError: true },
  });

export function useOnboardingQuery() {
  return useQuery(onboardingQueryOptions());
}
