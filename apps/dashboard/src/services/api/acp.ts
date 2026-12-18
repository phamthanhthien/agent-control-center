import type {
  AcpActionResult,
  AcpApprovals,
  AcpDecision,
  AcpModelsAnswer,
  AcpPage,
  AcpRepoDetails,
  AcpSessionState,
  AcpStartInput,
} from '@acc/server-client/browser';
import { api, unwrap } from './client';

/* The Agents page routes (/api/v1/acp/*). Live state arrives over the ACP stream (services/live/acp-live.ts); these are the
 * first reads, the fallback while the stream is down, and the writes. */

const v1 = () => api().api.v1.acp;

/** GET /api/v1/acp/page: agents, workspaces and the sessions list. */
export function getAcpPage(signal?: AbortSignal): Promise<AcpPage> {
  return unwrap<AcpPage>(v1().page.$get(undefined, { init: { signal } }));
}

/** GET /api/v1/acp/approvals: the cards that wait over every ACP session. */
export function getAcpApprovals(signal?: AbortSignal): Promise<AcpApprovals> {
  return unwrap<AcpApprovals>(v1().approvals.$get(undefined, { init: { signal } }));
}

/** GET /api/v1/acp/sessions/:id/state: host state, agents and cards of one session. */
export function getAcpState(id: string, signal?: AbortSignal): Promise<AcpSessionState> {
  return unwrap<AcpSessionState>(v1().sessions[':id'].state.$get({ param: { id } }, { init: { signal } }));
}

/** GET /api/v1/acp/repos/:id: branch, changes and worktrees of a registered repository, for the new-session form. */
export function getAcpRepo(id: string, signal?: AbortSignal): Promise<AcpRepoDetails> {
  return unwrap<AcpRepoDetails>(v1().repos[':id'].$get({ param: { id } }, { init: { signal } }));
}

/** GET /api/v1/acp/agents/:agent/models: the models an agent offers (cached 24 h on the server; `refresh` asks again). */
export function getAgentModels(agent: string, refresh: boolean, signal?: AbortSignal): Promise<AcpModelsAnswer> {
  const url = v1().agents[':agent'].models.$url({ param: { agent } });
  if (refresh) url.searchParams.set('refresh', '1');
  return unwrap<AcpModelsAnswer>(fetch(url, { signal, headers: { accept: 'application/json' } }));
}

/*
 * The write routes read their JSON body themselves (no validator in the route table), so the typed client has no `json` input
 * for them: the URL comes from the typed client and the body is posted with fetch.
 */
const post = (url: URL, body?: unknown) =>
  fetch(url, {
    method: 'POST',
    headers: { accept: 'application/json', 'x-acc-request': '1', ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

export function startAcpSession(input: AcpStartInput): Promise<AcpActionResult> {
  return unwrap<AcpActionResult>(post(v1().sessions.$url(), input));
}

export function sendAcpPrompt(input: { sessionId: string; text: string; agent?: string; model?: string; readOnly?: boolean }): Promise<AcpActionResult> {
  const { sessionId, ...body } = input;
  return unwrap<AcpActionResult>(post(v1().sessions[':id'].prompt.$url({ param: { id: sessionId } }), body));
}

export type AcpSessionAction = 'cancel' | 'stop' | 'resume';

export function runAcpSessionAction(id: string, action: AcpSessionAction): Promise<AcpActionResult> {
  const route = v1().sessions[':id'];
  const url =
    action === 'cancel' ? route.cancel.$url({ param: { id } }) : action === 'stop' ? route.stop.$url({ param: { id } }) : route.resume.$url({ param: { id } });
  return unwrap<AcpActionResult>(post(url));
}

export function answerAcpPermission(id: string, decision: AcpDecision): Promise<AcpActionResult> {
  return unwrap<AcpActionResult>(post(v1().permissions[':id'].$url({ param: { id } }), { decision }));
}

/** Archive or restore sessions (POST /api/v1/sessions/archive). A running session can be archived: it only leaves the list. */
export async function archiveAcpSessions(op: 'archive' | 'unarchive', ids: string[]): Promise<{ count: number }> {
  const answer = await unwrap<{ count: number }>(post(api().api.v1.sessions.archive.$url(), { op, ids }));
  return { count: answer.count };
}

export interface DeleteSessionsResult {
  deleted: string[];
  /** Ids that were kept, each with the reason the server gave. */
  refused: { id: string; reason: 'live' | 'worktree' | 'unknown' }[];
}

/** Delete ended sessions with their rows and files (POST /api/v1/sessions/delete). Live and worktree-owning sessions come back as refused. */
export async function deleteAcpSessions(ids: string[], withChildren: boolean): Promise<DeleteSessionsResult> {
  const answer = await unwrap<DeleteSessionsResult>(post(api().api.v1.sessions.delete.$url(), { ids, ...(withChildren ? { withChildren: true } : {}) }));
  return { deleted: answer.deleted, refused: answer.refused };
}
