import type { InstallKind } from './discover.js';

/**
 * Which kinds of content each adapter writes. The adapters are pluggable, so this table is the one place that says
 * what an adapter can carry; the preview intersects it with the targets enabled in `acc.config.yaml`, and the UI never
 * names a tool. An adapter missing from the table is shown as carrying nothing.
 *
 * Prompts and MCP-served content reach every enabled agent through the ACC MCP server, so they only need the adapter
 * to write an MCP entry. Keep this in step with the `render*` functions of `packages/adapters/*`.
 */
export const INSTALL_CAPABILITIES: Record<string, readonly InstallKind[]> = {
  cursor: ['rule', 'skill', 'prompt', 'mcp'],
  kiro: ['rule', 'skill', 'prompt', 'mcp'],
  'claude-code': ['rule', 'skill', 'prompt', 'mcp'],
  codex: ['rule', 'skill', 'prompt', 'mcp'],
  'agents-md': ['rule'],
  hermes: ['prompt', 'mcp'],
};

/** Ids of the enabled adapters (by their `use`) that can carry a kind. */
export function adaptersFor(kind: InstallKind, enabled: readonly { id: string; use: string }[]): string[] {
  return enabled.filter((target) => (INSTALL_CAPABILITIES[target.use.replace(/^builtin:/, '')] ?? []).includes(kind)).map((target) => target.id);
}
