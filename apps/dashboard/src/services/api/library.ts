import type {
  ApplySwitchesReport,
  LibraryAgentsResponse,
  LibraryPromptsResponse,
  LibraryToolsResponse,
  McpData,
  RuleDetailReport,
  SkillDetailReport,
  SwitchChangeInput,
  SwitchDataPage,
} from '@acc/server-client/browser';
import { api, ApiError, unwrap } from './client';

/** GET /api/v1/library/switches: rules (whole) and one slice of the skills. `limit` 0 reads the rules only. */
export function getSwitches(offset: number, limit: number, signal?: AbortSignal): Promise<SwitchDataPage> {
  return unwrap<SwitchDataPage>(api().api.v1.library.switches.$get({ query: { offset: String(offset), limit: String(limit) } }, { init: { signal } }));
}

/** GET /api/v1/library/rules/:id: one rule with its raw frontmatter and body. */
export function getRuleDetail(id: string, signal?: AbortSignal): Promise<RuleDetailReport> {
  return unwrap<RuleDetailReport>(api().api.v1.library.rules[':id'].$get({ param: { id } }, { init: { signal } }));
}

/** GET /api/v1/library/skills/:id: one skill's body and file list, loaded when its page opens. */
export function getSkillDetail(name: string, signal?: AbortSignal): Promise<SkillDetailReport> {
  return unwrap<SkillDetailReport>(api().api.v1.library.skills[':id'].$get({ param: { id: name } }, { init: { signal } }));
}

/** GET /api/v1/library/prompts */
export function getPrompts(signal?: AbortSignal): Promise<LibraryPromptsResponse> {
  return unwrap<LibraryPromptsResponse>(api().api.v1.library.prompts.$get(undefined, { init: { signal } }));
}

/** GET /api/v1/library/agents */
export function getAgents(signal?: AbortSignal): Promise<LibraryAgentsResponse> {
  return unwrap<LibraryAgentsResponse>(api().api.v1.library.agents.$get(undefined, { init: { signal } }));
}

/** GET /api/v1/library/tools */
export function getTools(signal?: AbortSignal): Promise<LibraryToolsResponse> {
  return unwrap<LibraryToolsResponse>(api().api.v1.library.tools.$get(undefined, { init: { signal } }));
}

/** GET /api/v1/integrations/mcp: MCP servers, hooks and lint. */
export function getMcp(signal?: AbortSignal): Promise<McpData> {
  return unwrap<McpData>(api().api.v1.integrations.mcp.$get(undefined, { init: { signal } }));
}

/** POST /api/v1/library/switches: validate the batch, write it in one transaction, sync the workspaces it touched. */
export async function postSwitches(changes: SwitchChangeInput[]): Promise<AppliedSwitches> {
  const response = await api().api.v1.library.switches.$post(undefined, {
    init: { body: JSON.stringify(changes), headers: { 'content-type': 'application/json' } },
  });
  if (response.status === 422) {
    // A rejected batch writes nothing; the server says why, one line per problem.
    const body = (await response.json()) as { errors?: string[] };
    throw new ApiError(422, 'rejected', (body.errors ?? []).join(' ') || 'The changes were rejected');
  }
  return unwrap<AppliedSwitches>(Promise.resolve(response));
}

export type AppliedSwitches = Extract<ApplySwitchesReport, { ok: true }>;
