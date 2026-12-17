import { keepPreviousData, queryOptions, useQuery } from '@tanstack/react-query';
import { getAllSwitches, getSwitches } from '@/services/api/library';
import { libraryKeys } from './query-keys';

/** Skills shown per page of the Skills list. The server caps one request at 500. */
export const SKILLS_PAGE_SIZE = 50;

export const switchesQueryOptions = (offset: number, limit: number) =>
  queryOptions({
    queryKey: libraryKeys.switchPage(offset, limit),
    queryFn: ({ signal }) => getSwitches(offset, limit, signal),
    placeholderData: keepPreviousData,
    meta: { ignoreError: true },
  });

/** Rules and switch state, without any skills. */
export const rulesQueryOptions = () => switchesQueryOptions(0, 0);

export function useSwitchesQuery(offset: number, limit: number) {
  return useQuery(switchesQueryOptions(offset, limit));
}

/** Rules and every skill, whole (the Rules and Skills lists of apps/web). */
export const allSwitchesQueryOptions = () =>
  queryOptions({
    queryKey: libraryKeys.switchAll(),
    queryFn: ({ signal }) => getAllSwitches(signal),
    placeholderData: keepPreviousData,
    meta: { ignoreError: true },
  });

export function useAllSwitchesQuery() {
  return useQuery(allSwitchesQueryOptions());
}
