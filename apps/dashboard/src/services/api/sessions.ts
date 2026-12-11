import type { HookHealthReport, SessionsPageResponse, SessionsQuery, SessionsStampResponse } from '@acc/server-client/browser';
import { api, unwrap } from './client';

/** GET /api/v1/sessions: one filtered page of the Sessions list. */
export function getSessionsPage(query: SessionsQuery, signal?: AbortSignal): Promise<SessionsPageResponse> {
  return unwrap<SessionsPageResponse>(api().api.v1.sessions.$get({ query }, { init: { signal } }));
}

/** GET /api/v1/sessions/stamp: digest of the sessions table; it changes when any session moves. */
export function getSessionsStamp(signal?: AbortSignal): Promise<SessionsStampResponse> {
  return unwrap<SessionsStampResponse>(api().api.v1.sessions.stamp.$get(undefined, { init: { signal } }));
}

/** GET /api/v1/hooks/health: hook health rows of the tools switched on. */
export function getHookHealth(signal?: AbortSignal): Promise<HookHealthReport> {
  return unwrap<HookHealthReport>(api().api.v1.hooks.health.$get(undefined, { init: { signal } }));
}
