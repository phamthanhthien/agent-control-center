import { useQuery } from '@tanstack/react-query';
import { consoleApi, consoleDataOrNull } from '@/services/api/console';
import { consoleKeys } from './useChildrenQuery';

/** Dirty and ahead/behind of a session's worktree, read when it is wanted and again when `tick` changes. Null when it has none. */
export function useWorktreeInfoQuery(sessionId: string | null, tick: unknown) {
  return useQuery({
    queryKey: [...consoleKeys.worktree(sessionId ?? ''), String(tick)],
    queryFn: () => consoleDataOrNull(consoleApi().worktree(sessionId as string)),
    enabled: Boolean(sessionId),
    staleTime: 0,
    meta: { ignoreError: true },
  });
}
