import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query';
import { ApiError } from '@/services/api/client';

/*
 * One QueryClient for the app. Errors are reported in one place (the global onError handlers below); a query or
 * mutation that handles its own errors opts out with `meta: { ignoreError: true }`.
 */

declare module '@tanstack/react-query' {
  interface Register {
    queryMeta: { ignoreError?: boolean };
    mutationMeta: { ignoreError?: boolean };
  }
}

export type ErrorListener = (error: unknown) => void;
const listeners = new Set<ErrorListener>();

/** Subscribe to errors that no query or mutation handled itself (the shell shows them as a toast). */
export function onUnhandledError(listener: ErrorListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Show a failure that has no query or mutation behind it (a write action's refusal) in the same toaster. */
export function reportError(error: unknown): void {
  for (const listener of listeners) listener(error);
}

function report(error: unknown, meta: { ignoreError?: boolean } | undefined) {
  if (meta?.ignoreError) return;
  for (const listener of listeners) listener(error);
}

/** Do not hammer a server that is not running or refused the request; retry other failures twice. */
export function shouldRetry(failureCount: number, error: unknown): boolean {
  if (error instanceof ApiError && (error.status === 503 || error.status === 401 || error.status === 403 || error.status === 404)) return false;
  return failureCount < 2;
}

export function createQueryClient() {
  return new QueryClient({
    queryCache: new QueryCache({ onError: (error, query) => report(error, query.meta) }),
    mutationCache: new MutationCache({ onError: (error, _vars, _ctx, mutation) => report(error, mutation.meta) }),
    defaultOptions: {
      queries: {
        staleTime: 15_000,
        gcTime: 5 * 60_000,
        retry: shouldRetry,
        refetchOnWindowFocus: true,
      },
      mutations: { retry: false },
    },
  });
}

export const queryClient = createQueryClient();
