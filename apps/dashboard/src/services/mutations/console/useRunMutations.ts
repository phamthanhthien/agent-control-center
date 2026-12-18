import { useMutation } from '@tanstack/react-query';
import { consoleApi, consoleResult } from '@/services/api/console';

/** Start a command of the session folder. */
export function useStartRunMutation() {
  return useMutation({
    mutationFn: ({ sessionId, commandId }: { sessionId: string; commandId: string }) => consoleResult(consoleApi().startRun(sessionId, commandId)),
    meta: { ignoreError: true },
  });
}

/** Stop or restart a run, or read the "send to agent" text of a failed one (`failure`, the text is in the result). */
export function useRunActionMutation() {
  return useMutation({
    mutationFn: ({ sessionId, runId, action }: { sessionId: string; runId: string; action: 'stop' | 'restart' | 'failure' }) =>
      consoleResult(consoleApi().runAction(sessionId, runId, action)),
    meta: { ignoreError: true },
  });
}
