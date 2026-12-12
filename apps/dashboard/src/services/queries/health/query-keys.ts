/** Query keys of the Health page. */
export const healthKeys = {
  all: ['health'] as const,
  report: () => [...healthKeys.all, 'report'] as const,
};
