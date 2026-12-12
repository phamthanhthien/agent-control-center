import { useCallback } from 'react';
import { getRouteApi } from '@tanstack/react-router';
import { withFilter, withPage, type SessionsSearch, type SessionsSearchKey } from '../lib/sessions-search';

const route = getRouteApi('/sessions/');

/** Filters and the page live in the URL; changing one replaces the history entry and keeps the scroll position. */
export function useSessionsNav() {
  const search = route.useSearch();
  const navigate = route.useNavigate();
  const go = useCallback((next: SessionsSearch) => void navigate({ search: next, replace: true, resetScroll: false }), [navigate]);
  return {
    search,
    setFilter: (key: Exclude<SessionsSearchKey, 'page'>, value: string | number | null) => go(withFilter(search, key, value)),
    setPage: (page: number) => go(withPage(search, page)),
    clear: () => go({}),
  };
}
