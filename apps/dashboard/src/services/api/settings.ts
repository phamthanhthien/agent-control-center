import type { PrivacyData, SystemData } from '@acc/server-client/browser';
import { api, ApiError, unwrap } from './client';

/** GET /api/v1/settings/privacy: the telemetry switch and the session-content switch of every workspace. */
export function getPrivacy(signal?: AbortSignal): Promise<PrivacyData> {
  return unwrap<PrivacyData>(api().api.v1.settings.privacy.$get(undefined, { init: { signal } }));
}

const JSON_HEADERS = { 'content-type': 'application/json' };

/** Read the server's reason of a 422 so the toast says why the switch did not change. */
async function ok(response: { ok: boolean; status: number; json(): Promise<unknown> }): Promise<void> {
  if (response.status === 422) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new ApiError(422, 'rejected', body?.error ?? 'The change was rejected');
  }
  await unwrap<unknown>(Promise.resolve(response));
}

/** POST /api/v1/settings/privacy/content: same as `acc content on|off --workspace <id>`. */
export async function postContentSwitch(workspaceId: string, on: boolean): Promise<void> {
  await ok(await api().api.v1.settings.privacy.content.$post(undefined, { init: { body: JSON.stringify({ workspaceId, on }), headers: JSON_HEADERS } }));
}

/** POST /api/v1/settings/privacy/telemetry: same as `acc telemetry on|off`. */
export async function postTelemetrySwitch(on: boolean): Promise<void> {
  await ok(await api().api.v1.settings.privacy.telemetry.$post(undefined, { init: { body: JSON.stringify({ on }), headers: JSON_HEADERS } }));
}

/** GET /api/v1/settings/system: paths, registry, machine and build facts (Settings > Paths & database and About). */
export function getSystem(signal?: AbortSignal): Promise<SystemData> {
  return unwrap<SystemData>(api().api.v1.settings.system.$get(undefined, { init: { signal } }));
}
