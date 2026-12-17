/** The models the start form offers: what the agent listed now, then models seen in past sessions that it did not list. */
export function mergeModels(probed: string[], recent: string[]): string[] {
  return [...new Set([...probed, ...recent])];
}
