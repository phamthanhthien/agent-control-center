/** Query keys of the Spec Kit pages. */
export const speckitKeys = {
  all: ['speckit'] as const,
  overview: () => [...speckitKeys.all, 'overview'] as const,
  extensions: () => [...speckitKeys.all, 'extensions'] as const,
};
