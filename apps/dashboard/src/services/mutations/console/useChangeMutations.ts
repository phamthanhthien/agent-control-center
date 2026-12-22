import { useMutation } from '@tanstack/react-query';
import { consoleApi, consoleData, consoleResult } from '@/services/api/console';

/** Put one changed file back to the base (the agent must not be mid-turn). The refusal comes back in the result. */
export function useRevertChangeMutation() {
  return useMutation({
    mutationFn: ({ sessionId, path }: { sessionId: string; path: string }) => consoleResult(consoleApi().revert(sessionId, path)),
    meta: { ignoreError: true },
  });
}

/** Commit the ticked files with the message. A refused message comes back with the checker's lines in `errors`. */
export function useCommitChangesMutation() {
  return useMutation({
    mutationFn: ({ sessionId, paths, message }: { sessionId: string; paths: string[]; message: string }) =>
      consoleResult(consoleApi().commit(sessionId, paths, message)),
    meta: { ignoreError: true },
  });
}

/** A Conventional Commits subject suggested from the ticked files. */
export function useSuggestCommitMutation() {
  return useMutation({
    mutationFn: ({ sessionId, paths }: { sessionId: string; paths: string[] }) => consoleData(consoleApi().suggestCommit(sessionId, paths)),
    meta: { ignoreError: true },
  });
}
