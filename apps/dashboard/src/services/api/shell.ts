import type { SearchResponse, ShellResponse } from '@acc/server-client/browser';
import { api, unwrap } from './client';

/** GET /api/v1/shell: machine, rules version, drift count and enabled tools for the app shell. */
export function getShell(signal?: AbortSignal): Promise<ShellResponse> {
  return unwrap<ShellResponse>(api().api.v1.shell.$get(undefined, { init: { signal } }));
}

/** GET /api/v1/search: the command palette entries (pages, rules, skills, prompts, agents, workspaces, sessions). */
export function getSearch(signal?: AbortSignal): Promise<SearchResponse> {
  return unwrap<SearchResponse>(api().api.v1.search.$get(undefined, { init: { signal } }));
}
