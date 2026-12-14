/** Query keys of the Architecture (Archify) page. */
export const archifyKeys = {
  all: ['archify'] as const,
  page: () => [...archifyKeys.all, 'page'] as const,
};
