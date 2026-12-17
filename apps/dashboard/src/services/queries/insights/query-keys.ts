/** Query keys of the Insights page. The range is part of the key, so each range is cached on its own. */
export const insightsKeys = {
  all: ['insights'] as const,
  range: (from: string, to: string) => [...insightsKeys.all, 'range', from, to] as const,
};
