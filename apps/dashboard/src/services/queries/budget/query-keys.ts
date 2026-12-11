/** Query keys of the context budget. */
export const budgetKeys = {
  all: ['budget'] as const,
  thresholds: () => [...budgetKeys.all, 'thresholds'] as const,
  trend: (id: string) => [...budgetKeys.all, 'trend', id] as const,
};
