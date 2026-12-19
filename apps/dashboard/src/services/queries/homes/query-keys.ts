/** Query keys of the home repo pages (Settings > Homes, the Home line of a workspace). */
export const homesKeys = {
  all: ['homes'] as const,
  list: () => [...homesKeys.all, 'list'] as const,
  workspace: (id: string) => [...homesKeys.all, 'workspace', id] as const,
};
