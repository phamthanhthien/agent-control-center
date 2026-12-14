/** Query keys of the Settings pages that read from the server. */
export const settingsKeys = {
  all: ['settings'] as const,
  privacy: () => [...settingsKeys.all, 'privacy'] as const,
  system: () => [...settingsKeys.all, 'system'] as const,
};
