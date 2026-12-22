import type { ArchifyPage, FlowActionResult, FlowDefaults, SpecFlowPage } from '@acc/server-client/browser';
import { api, unwrap } from './client';

/* The Architecture (Archify) and Spec Kit flow routes. The write routes read their JSON body themselves (no validator in the
 * route table), so the URL comes from the typed client and the body is posted with fetch, as in services/api/acp.ts. */

const post = (url: URL, body: unknown) =>
  fetch(url, { method: 'POST', headers: { accept: 'application/json', 'x-acc-request': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) });

/** GET /api/v1/archify: what is built for each workspace, and the overview. */
export function getArchify(signal?: AbortSignal): Promise<ArchifyPage> {
  return unwrap<ArchifyPage>(api().api.v1.archify.$get(undefined, { init: { signal } }));
}

/** POST /api/v1/archify/build: one workspace, or all of them and the overview. The answer is one line, ok or not. */
export function buildArchify(workspaceId?: string): Promise<FlowActionResult> {
  return unwrap<FlowActionResult>(post(api().api.v1.archify.build.$url(), workspaceId === undefined ? {} : { workspaceId }));
}

/** URL of a built diagram page (shown in a sandboxed iframe). The server serves only a plain `.html` name of its cache. */
export function archifyFileUrl(file: string): string {
  return `/api/v1/archify/files/${encodeURIComponent(file)}`;
}

/** GET /api/v1/speckit/defaults: ACC's default switch of the six core steps. */
export function getFlowDefaults(signal?: AbortSignal): Promise<FlowDefaults> {
  return unwrap<FlowDefaults>(api().api.v1.speckit.defaults.$get(undefined, { init: { signal } }));
}

/** POST /api/v1/speckit/defaults */
export function postFlowDefault(step: string, enabled: boolean): Promise<FlowActionResult> {
  return unwrap<FlowActionResult>(post(api().api.v1.speckit.defaults.$url(), { step, enabled }));
}

/** GET /api/v1/speckit/specs/:workspace/:feature: the flow of one spec. 404 when the workspace or folder is unknown. */
export function getSpecFlow(workspace: string, feature: string, signal?: AbortSignal): Promise<SpecFlowPage> {
  return unwrap<SpecFlowPage>(api().api.v1.speckit.specs[':workspace'][':feature'].$get({ param: { workspace, feature } }, { init: { signal } }));
}

type SpecRoute = 'switch' | 'reset' | 'agent';

/** POST one of the three per-spec writes. The path is built by hand: the client's `$url` takes the same param shape. */
function postSpec(route: SpecRoute, workspace: string, feature: string, body: unknown): Promise<FlowActionResult> {
  const spec = api().api.v1.speckit.specs[':workspace'][':feature'];
  const param = { workspace, feature };
  const url = route === 'switch' ? spec.switch.$url({ param }) : route === 'reset' ? spec.reset.$url({ param }) : spec.agent.$url({ param });
  return unwrap<FlowActionResult>(post(url, body));
}

/** Switch a node on or off for one spec (ACC's own choice; Spec Kit files are not touched). */
export function postSpecSwitch(workspace: string, feature: string, nodeKey: string, enabled: boolean): Promise<FlowActionResult> {
  return postSpec('switch', workspace, feature, { nodeKey, enabled });
}

/** "Use default": remove this spec's own choice for a node. */
export function postSpecReset(workspace: string, feature: string, nodeKey: string): Promise<FlowActionResult> {
  return postSpec('reset', workspace, feature, { nodeKey });
}

/** Assign an agent to the whole flow (empty key) or one node. `null` removes it. Nothing is started. */
export function postSpecAgent(workspace: string, feature: string, nodeKey: string, agent: string | null): Promise<FlowActionResult> {
  return postSpec('agent', workspace, feature, { nodeKey, agent });
}
