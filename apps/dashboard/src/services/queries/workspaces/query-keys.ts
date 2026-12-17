/** Query keys of the Workspaces pages. Every key starts with the domain. */
export const workspacesKeys = {
  all: ['workspaces'] as const,
  list: () => [...workspacesKeys.all, 'list'] as const,
  detail: (id: string) => [...workspacesKeys.all, 'detail', id] as const,
  projectOnly: (id: string) => [...workspacesKeys.all, 'project-only', id] as const,
};
