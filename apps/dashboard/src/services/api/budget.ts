import type { BudgetThresholdsResponse, BudgetTrendResponse } from '@acc/server-client/browser';
import { api, unwrap } from './client';

/** GET /api/v1/budget/thresholds: the context budget limits, defaults filled in. */
export function getBudgetThresholds(signal?: AbortSignal): Promise<BudgetThresholdsResponse> {
  return unwrap<BudgetThresholdsResponse>(api().api.v1.budget.thresholds.$get(undefined, { init: { signal } }));
}

/** GET /api/v1/budget/trend/:id: 30 days of budget snapshots of one workspace, per agent. */
export function getBudgetTrend(id: string, signal?: AbortSignal): Promise<BudgetTrendResponse> {
  return unwrap<BudgetTrendResponse>(api().api.v1.budget.trend[':id'].$get({ param: { id } }, { init: { signal } }));
}
