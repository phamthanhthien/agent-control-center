import { useCallback } from 'react';
import { getRouteApi } from '@tanstack/react-router';
import { withFilter, type WorkspacesSearch } from '../lib/workspaces-search';

const route = getRouteApi('/workspaces/');

/** The tab and the filters live in the URL; changing one replaces the history entry and keeps the scroll position. */
export function useWorkspacesNav() {
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const go = useCallback((next: WorkspacesSearch) => void navigate({ search: next, replace: true, resetScroll: false }), [navigate]);
  return {
    search,
    setTab: (tab: 'repos' | 'drift') => go({ ...search, tab: tab === 'repos' ? undefined : tab }),
    setFilter: (key: 'q' | 'status' | 'adapter' | 'sort', value: string) => go(withFilter(search, key, value)),
    clear: () => go({ tab: search.tab, sort: search.sort }),
  };
}
