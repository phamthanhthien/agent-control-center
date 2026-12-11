import { useCallback } from 'react';
import { getRouteApi } from '@tanstack/react-router';
import { withMemoryFilter, withMemoryPage, withMemoryTab, type MemoryFilterKey, type MemorySearch, type MemoryTab } from '../lib/memory-search';

const route = getRouteApi('/memory/');

/** Tab, filters and page live in the URL; changing one replaces the history entry and keeps the scroll position. */
export function useMemoryNav() {
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const go = useCallback((next: MemorySearch) => void navigate({ search: next, replace: true, resetScroll: false }), [navigate]);
  return {
    search,
    setFilter: (key: MemoryFilterKey, value: string | number | null) => go(withMemoryFilter(search, key, value)),
    setTab: (tab: MemoryTab) => go(withMemoryTab(search, tab)),
    setPage: (page: number) => go(withMemoryPage(search, page)),
    clear: () => go(search.tab ? { tab: search.tab } : {}),
  };
}
