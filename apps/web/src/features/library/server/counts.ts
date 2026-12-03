import 'server-only';
import { readCatalog } from '@/lib/server/catalog';
import { loadHooks, loadMcpServers, loadTools } from '@acc/core';

/** Item counts shown next to the Library sub-nav entries. Missing registry means no counts. */
export function readLibraryCounts(): Record<string, number | null> {
  try {
    const { root, registry } = readCatalog();
    return {
      rules: registry.rules.length + 1,
      skills: registry.skills.length,
      prompts: registry.prompts.length,
      agents: registry.agents.length,
      tools: toolCount(root),
      mcp: loadMcpServers(root).length,
      hooks: loadHooks(root).length,
    };
  } catch {
    return {};
  }
}

/** A tool file that fails validation must not hide the other counts. */
function toolCount(root: string): number | null {
  try {
    return loadTools(root).length;
  } catch {
    return null;
  }
}
