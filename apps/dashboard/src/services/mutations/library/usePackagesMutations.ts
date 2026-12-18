import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { InstallConfirmRequest } from '@acc/server-client/browser';
import {
  postApplyUpdate,
  postCheckUpdates,
  postInstallConfirm,
  postInstallPrepare,
  postPlanUpdate,
  postPurgeTrash,
  postRestore,
  postUninstall,
} from '@/services/api/library';
import { libraryKeys } from '@/services/queries/library/query-keys';

/*
 * Writes of Library > Packages. The pages show the server's reason inline (as apps/web did), so none of these reports
 * to the global toast. Whatever the outcome, the installed list and the trash are read again; installing or removing
 * also changes the rule, skill, prompt and MCP lists, so the whole Library is refreshed after a write.
 */

function useRefreshLibrary() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: libraryKeys.all });
}

/** Read a pasted link or upload into a preview. Nothing is written, so nothing is refreshed. */
export function useInstallPrepareMutation() {
  return useMutation({ mutationFn: (form: FormData) => postInstallPrepare(form), meta: { ignoreError: true } });
}

/** Install what a prepare token staged. */
export function useInstallConfirmMutation() {
  const refresh = useRefreshLibrary();
  return useMutation({
    mutationFn: (input: { token: string; request: InstallConfirmRequest }) => postInstallConfirm(input.token, input.request),
    meta: { ignoreError: true },
    onSettled: refresh,
  });
}

/** Ask the sources for newer versions. `force` asks every item; without it an item is asked at most once a day. */
export function useCheckUpdatesMutation() {
  const refresh = useRefreshLibrary();
  return useMutation({ mutationFn: (force: boolean) => postCheckUpdates(force), meta: { ignoreError: true }, onSettled: refresh });
}

/** Read the diff of an update. Nothing is written, so nothing is refreshed. */
export function usePlanUpdateMutation() {
  return useMutation({ mutationFn: (key: string) => postPlanUpdate(key), meta: { ignoreError: true } });
}

export function useApplyUpdateMutation() {
  const refresh = useRefreshLibrary();
  return useMutation({ mutationFn: (token: string) => postApplyUpdate(token), meta: { ignoreError: true }, onSettled: refresh });
}

export function useUninstallMutation() {
  const refresh = useRefreshLibrary();
  return useMutation({ mutationFn: (key: string) => postUninstall(key), meta: { ignoreError: true }, onSettled: refresh });
}

export function useRestoreMutation() {
  const refresh = useRefreshLibrary();
  return useMutation({ mutationFn: (id: string) => postRestore(id), meta: { ignoreError: true }, onSettled: refresh });
}

export function usePurgeTrashMutation() {
  const refresh = useRefreshLibrary();
  return useMutation({ mutationFn: () => postPurgeTrash(), meta: { ignoreError: true }, onSettled: refresh });
}
