/*
 * What every `find_*` tool shares (docs/design/tool-gateway.md §3.1): the answer is short by default, an agent that needs
 * more asks for it with `limit`, and several queries in one call are merged. `find_mcp` and the registry finders use
 * the same rules, so an agent learns them once.
 */

export const FIND_DEFAULT_LIMIT = 8;
export const FIND_MAX_LIMIT = 20;
export const FIND_MAX_QUERIES = 5;

export interface FindArgs {
  query?: string | undefined;
  queries?: string[] | undefined;
  limit?: number | undefined;
}

/** `limit` of a call: a whole number from 1 to 20, default 8. */
export function limitOf(limit: number | undefined): number {
  return Math.max(1, Math.min(Math.floor(limit ?? FIND_DEFAULT_LIMIT) || FIND_DEFAULT_LIMIT, FIND_MAX_LIMIT));
}

/** The queries of one call: `query` first, then `queries`, trimmed, without repeats, at most five. An empty list means "list". */
export function queriesOf(args: FindArgs): string[] {
  const all = [args.query ?? '', ...(args.queries ?? [])].map((item) => item.trim());
  const seen = [...new Set(all.filter((item) => item !== ''))].slice(0, FIND_MAX_QUERIES);
  return seen.length > 0 ? seen : [''];
}

/** Read the shared fields from the raw arguments of an MCP call. Anything of the wrong type is ignored. */
export function findArgsOf(args: Record<string, unknown>): FindArgs {
  return {
    query: typeof args.query === 'string' ? args.query : '',
    queries: Array.isArray(args.queries) ? args.queries.filter((item): item is string => typeof item === 'string') : undefined,
    limit: typeof args.limit === 'number' ? args.limit : undefined,
  };
}
