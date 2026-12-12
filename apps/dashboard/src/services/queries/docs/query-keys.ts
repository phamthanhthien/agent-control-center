/** Query keys of the Docs pages. */
export const docsKeys = {
  all: ['docs'] as const,
  files: () => [...docsKeys.all, 'files'] as const,
};
