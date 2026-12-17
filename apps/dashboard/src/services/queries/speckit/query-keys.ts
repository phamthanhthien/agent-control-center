/** Query keys of the Spec Kit pages. */
export const speckitKeys = {
  all: ['speckit'] as const,
  overview: () => [...speckitKeys.all, 'overview'] as const,
  extensions: () => [...speckitKeys.all, 'extensions'] as const,
  defaults: () => [...speckitKeys.all, 'defaults'] as const,
  /** The flow of one spec. `spec(workspace)` alone is the prefix of every spec of a workspace. */
  spec: (workspace: string, feature: string) => [...speckitKeys.all, 'spec', workspace, feature] as const,
};
