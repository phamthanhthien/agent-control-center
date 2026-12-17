import { useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter, useRouterState } from '@tanstack/react-router';

/*
 * TanStack Router equivalents of the next/navigation hooks the components ported from apps/web call, so their bodies
 * stay as they are: `usePathname`, `useSearchParams` and `useAppRouter` (`push`, `replace`, `back`, `refresh`).
 * `refresh` has no server render to redo here: it refetches the cached reads, which is what a refresh shows in apps/web.
 */

/** The current path, without query or hash. */
export function usePathname(): string {
  return useRouterState({ select: (state) => state.location.pathname });
}

/** The current query string as URLSearchParams (read only, like next/navigation's). */
export function useSearchParams(): URLSearchParams {
  const search = useRouterState({ select: (state) => state.location.searchStr });
  return useMemo(() => new URLSearchParams(search), [search]);
}

export interface AppRouter {
  push(href: string, options?: { scroll?: boolean }): void;
  replace(href: string, options?: { scroll?: boolean }): void;
  back(): void;
  refresh(): void;
}

/** Navigation by a path given as text (`/sessions?repo=a#x`), and a refresh that refetches every query on screen. */
export function useAppRouter(): AppRouter {
  const router = useRouter();
  const queryClient = useQueryClient();
  return useMemo<AppRouter>(
    () => ({
      push: (href, options) => void router.navigate({ href, resetScroll: options?.scroll !== false }),
      replace: (href, options) => void router.navigate({ href, replace: true, resetScroll: options?.scroll !== false }),
      back: () => router.history.back(),
      refresh: () => void queryClient.invalidateQueries(),
    }),
    [router, queryClient]
  );
}
