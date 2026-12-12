import { queryOptions, useQuery } from '@tanstack/react-query';
import { getPrompts } from '@/services/api/library';
import { libraryKeys } from './query-keys';

export const promptsQueryOptions = () =>
  queryOptions({
    queryKey: libraryKeys.prompts(),
    queryFn: ({ signal }) => getPrompts(signal),
    meta: { ignoreError: true },
  });

export function usePromptsQuery() {
  return useQuery(promptsQueryOptions());
}
