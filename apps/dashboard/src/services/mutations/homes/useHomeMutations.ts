import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { postHomeAdd, postHomeAddPreview, postHomePull, postHomePullPreview, postHomeRemove, postHomeReset } from '@/services/api/writes';

/*
 * The writes of the home repo pages. Each one reports its failure next to the button that started it, so none of them
 * toasts. A home changes the rules, skills and prompts the Library lists and what a workspace receives, so a write that
 * worked refetches those reads too.
 */

const AFFECTED = new Set(['homes', 'library', 'workspaces', 'search', 'shell', 'overview']);

function refreshAfterChange(queryClient: QueryClient): Promise<void> {
  return queryClient.invalidateQueries({ predicate: (query) => AFFECTED.has(String(query.queryKey[0])) });
}

/** What adding a home would do. Writes nothing. */
export function useHomeAddPreviewMutation() {
  return useMutation({ mutationFn: postHomeAddPreview, meta: { ignoreError: true } });
}

/** Register the home the preview described. */
export function useHomeAddMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: postHomeAdd,
    meta: { ignoreError: true },
    onSuccess: () => refreshAfterChange(queryClient),
  });
}

/** Fetch a cloned home and say what a pull would change. Writes nothing. */
export function useHomePullPreviewMutation() {
  return useMutation({ mutationFn: postHomePullPreview, meta: { ignoreError: true } });
}

/** Fast-forward a cloned home to the commit the preview showed. */
export function useHomePullMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, to }: { id: string; to?: string }) => postHomePull(id, to),
    meta: { ignoreError: true },
    onSuccess: () => refreshAfterChange(queryClient),
  });
}

/** Forget a home; the clone is deleted only with `deleteClone`. */
export function useHomeRemoveMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, deleteClone }: { id: string; deleteClone: boolean }) => postHomeRemove(id, deleteClone),
    meta: { ignoreError: true },
    onSuccess: () => refreshAfterChange(queryClient),
  });
}

/** Take the manifest values of a workspace again. */
export function useHomeResetMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: postHomeReset,
    meta: { ignoreError: true },
    onSuccess: () => refreshAfterChange(queryClient),
  });
}
