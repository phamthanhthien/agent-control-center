import type { IconName } from '@/components/common/icon-paths';

/*
 * Which AI tools the dashboard shows. One answer for every screen.
 *
 * "Enabled" is the existing source of truth: a target switched on in `acc.config.yaml` (`acc target enable|disable <id>`, or
 * the switch in Settings > AI tools). A tool that is switched off is not rendered in any picker, filter, tab, column, legend
 * or card. The one place that still lists every tool is the switch itself (Settings > AI tools): without it nothing could be
 * switched on again.
 *
 * What stays visible: history. A session or a memory that came from a tool that is switched off later is still listed when you
 * browse everything, with the tool's name; only the controls that create or target something (new session, filters, columns,
 * toggles) leave the tool out.
 *
 * This file has no server code, so client and server components both import it. The server reads the switches with
 * `readEnabledAgents` (lib/server/enabled-agents.ts); client components get them from `useEnabledAgents`
 * (components/layout/enabled-agents.tsx).
 */

/**
 * Every adapter (target) in the order the dashboard lists them. `agents-md` is an adapter that writes a file format, not an AI
 * tool: it appears in lists of adapters, never in a list of tools that run sessions.
 */
export const TARGET_IDS = ['cursor', 'kiro', 'agents-md', 'claude-code', 'codex', 'hermes'] as const;

/** The AI tools: the adapters that stand for a tool you run sessions in. */
export const AGENT_IDS = TARGET_IDS.filter((id) => id !== 'agents-md') as readonly ('cursor' | 'kiro' | 'claude-code' | 'codex' | 'hermes')[];

export type TargetId = (typeof TARGET_IDS)[number];

export const AGENT_LABELS: Record<TargetId, string> = {
  cursor: 'Cursor',
  kiro: 'Kiro',
  'agents-md': 'AGENTS.md',
  'claude-code': 'Claude Code',
  codex: 'Codex',
  hermes: 'Hermes Agent',
};

/** The id of an ACP agent (`claude`) as a target id (`claude-code`). The other ids are the same. */
const ACP_TARGET: Record<string, string> = { claude: 'claude-code' };

export function targetOfAgent(agentId: string): string {
  return ACP_TARGET[agentId] ?? agentId;
}

/** A tool's display name; an id ACC does not know is shown as it is. */
export function agentLabel(id: string): string {
  return AGENT_LABELS[id as TargetId] ?? id;
}

/**
 * The enabled adapters among all of them, in listing order. A custom adapter the user added to `acc.config.yaml` is kept
 * after the known ones.
 */
export function enabledTargetIds(enabledTargets: readonly string[]): string[] {
  const on = new Set(enabledTargets);
  const known = TARGET_IDS.filter((id) => on.has(id)) as string[];
  const custom = [...on].filter((id) => !(TARGET_IDS as readonly string[]).includes(id)).sort();
  return [...known, ...custom];
}

/** The enabled AI tools: the enabled adapters without `agents-md`. */
export function enabledAgentIds(enabledTargets: readonly string[]): string[] {
  return enabledTargetIds(enabledTargets).filter((id) => id !== 'agents-md');
}

/** Keep the items of an enabled tool. `pick` says which tool an item belongs to; an item of no tool is kept. */
export function onlyEnabled<T>(items: readonly T[], enabled: readonly string[], pick: (item: T) => string | null | undefined): T[] {
  const on = new Set(enabled);
  return items.filter((item) => {
    const id = pick(item);
    return id === null || id === undefined || on.has(id);
  });
}

/**
 * The options of a picker or a filter: the enabled tools, plus the one already selected when it is off (a link or a saved
 * filter that names it), so the control never shows a value that is not in its list.
 */
export function pickerAgents(enabled: readonly string[], selected?: string | null): string[] {
  return selected && !enabled.includes(selected) ? [...enabled, selected] : [...enabled];
}

/* Label and icon of a tool, as apps/web's sessions-common.tsx 	oolInfo gives them. The dashboard pages that are not ported yet import it from here. */
const TOOLS: Record<string, [label: string, icon: IconName]> = {
  cursor: ['Cursor', 'pointer'],
  kiro: ['Kiro', 'bot'],
  'claude-code': ['Claude Code', 'sparkles'],
  codex: ['Codex', 'term'],
  hermes: ['Hermes Agent', 'bot'],
};

export const toolInfo = (tool: string): [string, IconName] => TOOLS[tool] ?? [tool, 'bot'];
