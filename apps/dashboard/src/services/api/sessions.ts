import type {
  HookHealthReport,
  SessionDetailResponse,
  SessionEventsResponse,
  SessionSummaryResponse,
  SessionsPageResponse,
  SessionsQuery,
  SessionsStampResponse,
} from '@acc/server-client/browser';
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

/** GET /api/v1/sessions/:id/detail: one session with turns, timeline rows, stored content, files and debug events. */
export function getSessionDetail(id: string, signal?: AbortSignal): Promise<SessionDetailResponse> {
  return unwrap<SessionDetailResponse>(api().api.v1.sessions[':id'].detail.$get({ param: { id } }, { init: { signal } }));
}

/** GET /api/v1/sessions/:id: the list row and live stamp of one session (the live poller of the detail page). */
export function getSessionSummary(id: string, signal?: AbortSignal): Promise<SessionSummaryResponse> {
  return unwrap<SessionSummaryResponse>(api().api.v1.sessions[':id'].$get({ param: { id } }, { init: { signal } }));
}

/** GET /api/v1/sessions/:id/events: timeline rows after the fter seq, at most limit. */
export function getSessionEvents(id: string, after: number, limit = 500, signal?: AbortSignal): Promise<SessionEventsResponse> {
  return unwrap<SessionEventsResponse>(
    api().api.v1.sessions[':id'].events.$get({ param: { id }, query: { after: String(after), limit: String(limit) } } as { param: { id: string } }, {
      init: { signal },
    })
  );
}
