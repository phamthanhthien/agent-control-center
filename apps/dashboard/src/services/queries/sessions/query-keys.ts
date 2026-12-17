import type { SessionsQuery } from '@acc/server-client/browser';

/** Query keys of the Sessions page. The list key carries the exact query string the server is asked with. */
export const sessionsKeys = {
  all: ['sessions'] as const,
  lists: () => [...sessionsKeys.all, 'list'] as const,
  list: (query: SessionsQuery) => [...sessionsKeys.lists(), query] as const,
  stamp: () => [...sessionsKeys.all, 'stamp'] as const,
  hookHealth: () => [...sessionsKeys.all, 'hook-health'] as const,
  details: () => [...sessionsKeys.all, 'detail'] as const,
  detail: (id: string) => [...sessionsKeys.details(), id] as const,
  summary: (id: string) => [...sessionsKeys.all, 'summary', id] as const,
};
