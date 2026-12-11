import type { ShellResponse } from '@acc/server-client/browser';
import { api, unwrap } from './client';

/** GET /api/v1/shell: machine, rules version, drift count and enabled tools for the app shell. */
export function getShell(signal?: AbortSignal): Promise<ShellResponse> {
  return unwrap<ShellResponse>(api().api.v1.shell.$get(undefined, { init: { signal } }));
}
