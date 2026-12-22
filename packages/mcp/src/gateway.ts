/*
 * The gateway moved to `gateway/` (catalog, pool, tools). This file keeps the names the rest of the package and the
 * first version of its tests import.
 */
export {
  callGatewayTool,
  closeSharedGateway,
  createGateway,
  gatewayTools,
  gatewayToolsVia,
  searchGatewayTools,
  serverDefOf,
  sharedGateway,
  type FindMcpArgs,
  type FoundTool,
  type Gateway,
  type GatewayOptions,
  type LegacySearch,
} from './gateway/tools.js';
