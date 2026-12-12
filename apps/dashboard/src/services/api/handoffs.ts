import type { HandoffSwitchesResponse, RepoHandoffResponse, ThreadsResponse } from '@acc/server-client/browser';
import { api, unwrap } from './client';

/** GET /api/v1/threads: every thread of the workspaces with handoff on, newest first. */
export function getThreads(signal?: AbortSignal): Promise<ThreadsResponse> {
  return unwrap<ThreadsResponse>(api().api.v1.threads.$get(undefined, { init: { signal } }));
}

/** GET /api/v1/handoffs/switches: the global and per-workspace handoff switches. */
export function getHandoffSwitches(signal?: AbortSignal): Promise<HandoffSwitchesResponse> {
  return unwrap<HandoffSwitchesResponse>(api().api.v1.handoffs.switches.$get(undefined, { init: { signal } }));
}

/** GET /api/v1/handoffs/repos/:id: the newest thread of a workspace. */
export function getRepoHandoff(id: string, signal?: AbortSignal): Promise<RepoHandoffResponse> {
  return unwrap<RepoHandoffResponse>(api().api.v1.handoffs.repos[':id'].$get({ param: { id } }, { init: { signal } }));
}

/** GET /api/v1/handoffs/repos/:id/sessions/:session: the handoff of the thread a session belongs to. */
export function getSessionHandoff(workspace: string, session: string, signal?: AbortSignal): Promise<RepoHandoffResponse> {
  return unwrap<RepoHandoffResponse>(api().api.v1.handoffs.repos[':id'].sessions[':session'].$get({ param: { id: workspace, session } }, { init: { signal } }));
}
