import type { OverviewReport } from '@acc/server-client/browser';
import { api, unwrap } from './client';

/** GET /api/v1/overview: the Overview page, reduced on the server. */
export function getOverview(signal?: AbortSignal): Promise<OverviewReport> {
  return unwrap<OverviewReport>(api().api.v1.overview.$get(undefined, { init: { signal } }));
}
