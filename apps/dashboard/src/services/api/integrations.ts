import { api, unwrap } from './client';
import type { McpData, SpeckitData, SpeckitExtension, TargetsData } from './integrations-types';

/** GET /api/v1/integrations/targets: target cards and the workspace matrix. */
export function getTargets(signal?: AbortSignal): Promise<TargetsData> {
  return unwrap<TargetsData>(api().api.v1.integrations.targets.$get(undefined, { init: { signal } }));
}

/** GET /api/v1/integrations/mcp: MCP servers, hooks and registry lint. */
export function getMcp(signal?: AbortSignal): Promise<McpData> {
  return unwrap<McpData>(api().api.v1.integrations.mcp.$get(undefined, { init: { signal } }));
}

/** GET /api/v1/speckit: Spec Kit install state, constitutions and specs per workspace. */
export function getSpeckit(signal?: AbortSignal): Promise<SpeckitData> {
  return unwrap<SpeckitData>(api().api.v1.speckit.$get(undefined, { init: { signal } }));
}

/** GET /api/v1/speckit/extensions: the extensions kept in the registry. */
export function getSpeckitExtensions(signal?: AbortSignal): Promise<SpeckitExtension[]> {
  return unwrap<SpeckitExtension[]>(api().api.v1.speckit.extensions.$get(undefined, { init: { signal } }));
}
