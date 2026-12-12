/** Query keys of the integration pages (targets, MCP and hooks). */
export const integrationsKeys = {
  all: ['integrations'] as const,
  targets: () => [...integrationsKeys.all, 'targets'] as const,
  mcp: () => [...integrationsKeys.all, 'mcp'] as const,
};
