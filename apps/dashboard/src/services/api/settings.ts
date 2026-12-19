import type { ConfigDiffData, ConfigFilesData, ConfigHistoryData, ConfigRestoreResult, PrivacyData, SystemData } from '@acc/server-client/browser';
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

/** GET /api/v1/settings/config-files: the files ACC holds copies of, same as `acc config backups`. */
export function getConfigFiles(signal?: AbortSignal): Promise<ConfigFilesData> {
  return unwrap<ConfigFilesData>(api().api.v1.settings['config-files'].$get(undefined, { init: { signal } }));
}

/** GET /api/v1/settings/config-files/history: the copies and the write log of one file. */
export function getConfigHistory(path: string, signal?: AbortSignal): Promise<ConfigHistoryData> {
  return unwrap<ConfigHistoryData>(api().api.v1.settings['config-files'].history.$get({ query: { path } }, { init: { signal } }));
}

/** GET /api/v1/settings/config-files/diff: a copy against the file now, same as `acc config diff`, secrets masked. */
export function getConfigDiff(path: string, id: string, signal?: AbortSignal): Promise<ConfigDiffData> {
  return unwrap<ConfigDiffData>(api().api.v1.settings['config-files'].diff.$get({ query: { path, id } }, { init: { signal } }));
}

/** POST /api/v1/settings/config-files/restore: same as `acc config restore <path> --id <id> --yes`. */
export async function postConfigRestore(path: string, id: string): Promise<Extract<ConfigRestoreResult, { ok: true }>> {
  const response = await api().api.v1.settings['config-files'].restore.$post(undefined, {
    init: { body: JSON.stringify({ path, id }), headers: JSON_HEADERS },
  });
  if (response.status === 422) {
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new ApiError(422, 'rejected', body?.error ?? 'The file was not restored');
  }
  return unwrap<Extract<ConfigRestoreResult, { ok: true }>>(Promise.resolve(response));
}
