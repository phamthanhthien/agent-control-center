import { createRouter } from '@tanstack/react-router';
import { queryClient } from '@/configs/query-client';
import { routeTree } from '@/routeTree.gen';

/** Router context: route loaders prefetch through the same QueryClient the components read from. */
export interface RouterContext {
  queryClient: typeof queryClient;
}

export const router = createRouter({
  routeTree,
  context: { queryClient },
  // Hovering a link prefetches its route loader (and so its queries).
  defaultPreload: 'intent',
  // Loaders read through the query cache, which decides freshness; the router keeps nothing itself.
  defaultPreloadStaleTime: 0,
  scrollRestoration: true,
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
