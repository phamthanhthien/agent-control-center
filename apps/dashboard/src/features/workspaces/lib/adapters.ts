/* The builtin adapters as the workspace list draws them: a letter badge in a chart colour (same as apps/web). */

export const ADAPTERS = [
  { id: 'cursor', letter: 'C', chart: 'chart-1', name: 'Cursor' },
  { id: 'kiro', letter: 'K', chart: 'chart-2', name: 'Kiro' },
  { id: 'agents-md', letter: 'A', chart: 'chart-3', name: 'AGENTS.md' },
  { id: 'claude-code', letter: 'CC', chart: 'chart-5', name: 'Claude Code' },
  { id: 'codex', letter: 'Cx', chart: 'chart-4', name: 'Codex' },
  { id: 'hermes', letter: 'H', chart: 'chart-3', name: 'Hermes Agent' },
] as const;

/* Tailwind needs literal class names. */
export const ADAPTER_BADGE: Record<string, string> = {
  'chart-1': 'bg-chart-1/20 text-foreground dark:text-chart-1',
  'chart-2': 'bg-chart-2/20 text-foreground dark:text-chart-2',
  'chart-3': 'bg-chart-3/20 text-foreground dark:text-chart-3',
  'chart-4': 'bg-chart-4/20 text-foreground dark:text-chart-4',
  'chart-5': 'bg-chart-5/20 text-foreground dark:text-chart-5',
};

export const adapterInfo = (id: string) => ADAPTERS.find((adapter) => adapter.id === id);
