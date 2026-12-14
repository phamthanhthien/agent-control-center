import type { MachinesReport, OnboardingReport } from '@acc/server-client/browser';
import { api, ApiError, unwrap } from './client';

/** GET /api/v1/machines: this machine's facts, the registry version and the workspaces whose folder is gone. */
export function getMachines(signal?: AbortSignal): Promise<MachinesReport> {
  return unwrap<MachinesReport>(api().api.v1.machines.$get(undefined, { init: { signal } }));
}

/** GET /api/v1/onboarding: what the first-run wizard shows (machine, tools, registry, first workspace, targets). */
export function getOnboarding(signal?: AbortSignal): Promise<OnboardingReport> {
  return unwrap<OnboardingReport>(api().api.v1.onboarding.$get(undefined, { init: { signal } }));
}

/** POST /api/v1/onboarding/init: same as `acc init`. Resolves with the server's message; a 422 throws its reason. */
export async function postOnboardingInit(): Promise<string> {
  const response = await api().api.v1.onboarding.init.$post();
  if (response.status === 422) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new ApiError(422, 'rejected', body?.error ?? 'init failed');
  }
  return (await unwrap<{ ok: true; message: string }>(Promise.resolve(response))).message;
}
