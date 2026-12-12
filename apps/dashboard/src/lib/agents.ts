import type { IconName } from '@/components/common/icon-paths';

/* Which AI tools the dashboard lists, in the same order and with the same labels as apps/web (lib/agents.ts). */

export const TARGET_IDS = ['cursor', 'kiro', 'agents-md', 'claude-code', 'codex', 'hermes'] as const;

const TOOLS: Record<string, [label: string, icon: IconName]> = {
  cursor: ['Cursor', 'pointer'],
  kiro: ['Kiro', 'bot'],
  'claude-code': ['Claude Code', 'sparkles'],
  codex: ['Codex', 'term'],
  hermes: ['Hermes Agent', 'bot'],
};

export const toolInfo = (tool: string): [string, IconName] => TOOLS[tool] ?? [tool, 'bot'];

/** ACP agent ids that differ from their adapter target (apps/web lib/agents.ts). */
const ACP_TARGET: Record<string, string> = { claude: 'claude-code' };

/** The adapter target of an ACP agent id: `claude` writes `claude-code` sessions. */
export const targetOfAgent = (agentId: string): string => ACP_TARGET[agentId] ?? agentId;

/** The enabled AI tools: enabled adapters in listing order (custom ones sorted after), never `agents-md`. */
export function enabledAgentIds(enabledTargets: readonly string[]): string[] {
  const on = new Set(enabledTargets);
  const known = (TARGET_IDS as readonly string[]).filter((id) => on.has(id));
  const custom = [...on].filter((id) => !(TARGET_IDS as readonly string[]).includes(id)).sort();
  return [...known, ...custom].filter((id) => id !== 'agents-md');
}

/** Picker options: the enabled tools plus the selected one when it is switched off, so the control shows its value. */
export function pickerAgents(enabled: readonly string[], selected?: string | null): string[] {
  return selected && !enabled.includes(selected) ? [...enabled, selected] : [...enabled];
}
