import { useQuery } from '@tanstack/react-query';
import { consoleApi, consoleData, consoleDataOrNull } from '@/services/api/console';
import { consoleKeys } from './useChildrenQuery';

/** The earlier side chats of a session. */
export function useSideChatsQuery(parentId: string, enabled: boolean) {
  return useQuery({
    queryKey: consoleKeys.sideChats(parentId),
    queryFn: () => consoleData(consoleApi().sideChats(parentId)),
    enabled,
    staleTime: 0,
    meta: { ignoreError: true },
  });
}

/** One side chat thread. While the agent works the text is read once a second (partial answers are not in the stream state). */
export function useSideThreadQuery(sideId: string | null, poll: boolean) {
  return useQuery({
    queryKey: consoleKeys.side(sideId ?? ''),
    queryFn: () => consoleDataOrNull(consoleApi().sideChat(sideId as string)),
    enabled: Boolean(sideId),
    staleTime: 0,
    refetchInterval: poll ? 1000 : false,
    meta: { ignoreError: true },
  });
}
