import { useQueries } from '@tanstack/react-query';
import { agentsQueryOptions } from './useAgentsQuery';
import { mcpQueryOptions } from './useMcpQuery';
import { promptsQueryOptions } from './usePromptsQuery';
import { rulesQueryOptions } from './useSwitchesQuery';
import { toolsQueryOptions } from './useToolsQuery';

/**
 * Item counts next to the Library sub-navigation entries (apps/web `readLibraryCounts`), from the reads the pages
 * already make. A read that has not answered (or failed) leaves its count out.
 */
export function useLibraryCounts(): Record<string, number | null> {
  return useQueries({
    queries: [rulesQueryOptions(), promptsQueryOptions(), agentsQueryOptions(), toolsQueryOptions(), mcpQueryOptions()],
    combine: ([rules, prompts, agents, tools, mcp]) => {
      const counts: Record<string, number | null> = {};
      if (rules.data) {
        counts.rules = rules.data.rules.length;
        counts.skills = rules.data.skillsTotal;
      }
      if (prompts.data) counts.prompts = prompts.data.prompts.length;
      if (agents.data) counts.agents = agents.data.agents.length;
      if (tools.data) counts.tools = tools.data.error ? null : tools.data.tools.length;
      if (mcp.data) {
        counts.mcp = mcp.data.servers.length;
        counts.hooks = mcp.data.hooks.length;
      }
      return counts;
    },
  });
}
