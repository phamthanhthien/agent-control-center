import type { InsightsResponse } from '@acc/server-client/browser';
import { api, unwrap } from './client';

/** GET /api/v1/insights?from=&to=: the Insights tables for a range of local days. */
export function getInsights(range: { from: string; to: string }, signal?: AbortSignal): Promise<InsightsResponse> {
  return unwrap<InsightsResponse>(api().api.v1.insights.$get({ query: range }, { init: { signal } }));
}
