import { queryOptions, useQuery } from '@tanstack/react-query';
import { getSkillDetail } from '@/services/api/library';
import { libraryKeys } from './query-keys';

/** The body and file list of one skill. Not prefetched by the list: it is read when the skill page (or its preview) opens. */
export const skillQueryOptions = (name: string) =>
  queryOptions({
    queryKey: libraryKeys.skill(name),
    queryFn: ({ signal }) => getSkillDetail(name, signal),
    meta: { ignoreError: true },
  });

export function useSkillQuery(name: string, enabled = true) {
  return useQuery({ ...skillQueryOptions(name), enabled });
}
