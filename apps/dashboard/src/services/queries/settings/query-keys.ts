/** Query keys of the Settings pages that read from the server. */
export const settingsKeys = {
  all: ['settings'] as const,
  privacy: () => [...settingsKeys.all, 'privacy'] as const,
  system: () => [...settingsKeys.all, 'system'] as const,
  configFiles: () => [...settingsKeys.all, 'config-files'] as const,
  configHistory: (path: string) => [...settingsKeys.configFiles(), 'history', path] as const,
  configDiff: (path: string, id: string) => [...settingsKeys.configFiles(), 'diff', path, id] as const,
};
