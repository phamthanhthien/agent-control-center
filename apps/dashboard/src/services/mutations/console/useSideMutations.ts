import { useMutation } from '@tanstack/react-query';
import { consoleApi, consoleResult } from '@/services/api/console';

/** Ask the side chat: starts a chat with `agent`, or continues the chat `sideId`. */
export function useAskSideMutation() {
  return useMutation({
    mutationFn: ({ parentId, ...input }: { parentId: string; text: string; sideId?: string; agent?: string }) =>
      consoleResult(consoleApi().askSide(parentId, input)),
    meta: { ignoreError: true },
  });
}

export function useDeleteSideMutation() {
  return useMutation({
    mutationFn: (sideId: string) => consoleResult(consoleApi().deleteSide(sideId)),
    meta: { ignoreError: true },
  });
}
