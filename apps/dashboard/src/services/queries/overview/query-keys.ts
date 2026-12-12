/** Query keys of the Overview. Every key starts with the domain, so `invalidateQueries({ queryKey: overviewKeys.all })` hits all of them. */
export const overviewKeys = {
  all: ['overview'] as const,
  report: () => [...overviewKeys.all, 'report'] as const,
};
