import type { MemoryQuery } from '@acc/server-client/browser';

/** Query keys of Memory. Every key starts with the domain, so `invalidateQueries({ queryKey: memoryKeys.all })` hits all of them. */
export const memoryKeys = {
  all: ['memory'] as const,
  lists: () => [...memoryKeys.all, 'list'] as const,
  list: (query: MemoryQuery) => [...memoryKeys.lists(), query] as const,
  item: (id: string) => [...memoryKeys.all, 'item', id] as const,
  repo: (id: string) => [...memoryKeys.all, 'repo', id] as const,
  settings: () => [...memoryKeys.all, 'settings'] as const,
  recalls: (sessionId: string) => [...memoryKeys.all, 'recalls', sessionId] as const,
};
