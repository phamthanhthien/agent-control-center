import { queryOptions, useQuery } from '@tanstack/react-query';
import { consoleApi, consoleData } from '@/services/api/console';

export const consoleKeys = {
  all: ['console'] as const,
  children: (id: string) => [...consoleKeys.all, 'children', id] as const,
  childrenCount: (ids: string[]) => [...consoleKeys.all, 'children-count', ids.join(',')] as const,
  worktree: (id: string) => [...consoleKeys.all, 'worktree', id] as const,
  sideChats: (id: string) => [...consoleKeys.all, 'side', id] as const,
  side: (id: string) => [...consoleKeys.all, 'side-thread', id] as const,
};

/** Child sessions of a session, and its parent when it is a child. Read again every few seconds while the session is open. */
export const childrenQueryOptions = (id: string) =>
  queryOptions({
    queryKey: consoleKeys.children(id),
    queryFn: () => consoleData(consoleApi().children(id)),
    refetchInterval: 4000,
    meta: { ignoreError: true },
  });

export function useChildrenQuery(id: string | null) {
  return useQuery({ ...childrenQueryOptions(id ?? ''), enabled: Boolean(id) });
}

/** How many children (and theirs) the sessions have, for the delete confirm. */
export function useChildrenCountQuery(ids: string[], enabled: boolean) {
  return useQuery({
    queryKey: consoleKeys.childrenCount(ids),
    queryFn: async () => (await consoleData(consoleApi().childrenCount(ids))).count,
    enabled: enabled && ids.length > 0,
    staleTime: 0,
    meta: { ignoreError: true },
  });
}
