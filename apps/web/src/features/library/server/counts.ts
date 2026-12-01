import 'server-only';
import { readCatalog } from '@/lib/server/catalog';
import { loadHooks, loadMcpServers } from '@acc/core';

/** Item counts shown next to the Library sub-nav entries. Missing registry means no counts. */
export function readLibraryCounts(): Record<string, number> {
  try {
    const { root, registry } = readCatalog();
    return {
      rules: registry.rules.length + 1,
      skills: registry.skills.length,
      prompts: registry.prompts.length,
      agents: registry.agents.length,
      mcp: loadMcpServers(root).length,
      hooks: loadHooks(root).length,
    };
  } catch {
    return {};
  }
}
