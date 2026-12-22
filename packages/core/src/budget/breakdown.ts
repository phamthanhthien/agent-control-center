export const BUDGET_PARTS = ['rules', 'skills', 'mcp', 'memory', 'handoff'] as const;
export type BudgetPart = (typeof BUDGET_PARTS)[number];

export type BudgetItemKind = 'agent' | 'stub' | 'rule' | 'skill' | 'mcp-tools' | 'mcp-server' | 'memory' | 'profile' | 'handoff';

/** One thing an agent receives, with what it costs. */
export interface BudgetItem {
  part: BudgetPart;
  kind: BudgetItemKind;
  /** Rule id, skill name, MCP server id. */
  id: string;
  name: string;
  tokens: number;
  /** A rule or skill that can be moved to on-demand loading or switched off for the workspace. */
  movable: boolean;
  /** Skill source: `registry`, `speckit:<source>` or `tool:<id>`. */
  bundle?: string;
  /** The size is a fixed guess (an MCP server whose tools ACC cannot read). */
  estimated?: boolean;
  /** Repo-relative file the item comes from, when there is one. */
  path?: string;
}

export interface AgentSummary {
  agentId: string;
  parts: Record<BudgetPart, number>;
  total: number;
  /** Heaviest first; ties by id so the order is stable. */
  items: BudgetItem[];
}

export function summarizeAgent(agentId: string, items: BudgetItem[]): AgentSummary {
  const parts = Object.fromEntries(BUDGET_PARTS.map((part) => [part, 0])) as Record<BudgetPart, number>;
  for (const entry of items) parts[entry.part] += entry.tokens;
  const total = BUDGET_PARTS.reduce((sum, part) => sum + parts[part], 0);
  return { agentId, parts, total, items: [...items].sort((a, b) => b.tokens - a.tokens || a.id.localeCompare(b.id)) };
}
