/** Query keys of the app shell (sidebar, top bar). */
export const shellKeys = {
  all: ['shell'] as const,
  report: () => [...shellKeys.all, 'report'] as const,
  search: () => [...shellKeys.all, 'search'] as const,
};
