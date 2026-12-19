import type { HomesReport } from '@acc/server-client/browser';
import { api, unwrap } from './client';

/** GET /api/v1/homes: the added homes, what each holds and the workspaces that use it. Reads files only: no git, no network. */
export function getHomes(signal?: AbortSignal): Promise<HomesReport> {
  return unwrap<HomesReport>(api().api.v1.homes.$get(undefined, { init: { signal } }));
}
