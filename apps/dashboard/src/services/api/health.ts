import type { HealthReportResponse } from '@acc/server-client/browser';
import { api, unwrap } from './client';

/** GET /api/v1/health/report: the `acc doctor` checks with counts and a few facts. */
export function getHealthReport(signal?: AbortSignal): Promise<HealthReportResponse> {
  return unwrap<HealthReportResponse>(api().api.v1.health.report.$get(undefined, { init: { signal } }));
}
