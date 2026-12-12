import type { WorkspacesResponse } from '@acc/server-client/browser';
import { api, unwrap } from './client';

/** GET /api/v1/workspaces: every workspace with its runs, drift events and per-target counts. */
export function getWorkspaces(signal?: AbortSignal): Promise<WorkspacesResponse> {
  return unwrap<WorkspacesResponse>(api().api.v1.workspaces.$get(undefined, { init: { signal } }));
}

/** GET /api/v1/workspaces/:id: the same shape narrowed to one workspace. 404 (`not-found`) when it does not exist. */
export function getWorkspace(id: string, signal?: AbortSignal): Promise<WorkspacesResponse> {
  return unwrap<WorkspacesResponse>(api().api.v1.workspaces[':id'].$get({ param: { id } }, { init: { signal } }));
}
