/*
 * Pure parts of the Onboarding wizard of apps/web (onboarding-view.tsx): the six steps, the targets list and the
 * "CLI equivalent" text for the choices made so far.
 */

export const STEP_KEYS = [
  'v.ob_step_machine',
  'v.ob_step_tools',
  'v.ob_step_registry',
  'v.ob_step_workspace',
  'v.ob_step_targets',
  'v.ob_step_finish',
] as const;

export interface TargetOption {
  id: string;
  label: string;
  /** Key of the tool in the Tools step whose Found badge is shown, or null (AGENTS.md has no tool). */
  tool: string | null;
  /** i18n key of the note under the target, or a literal path when `pathMono`. */
  path: string;
  pathMono: boolean;
}

export const TARGETS: TargetOption[] = [
  { id: 'cursor', label: 'Cursor', tool: 'cursor', path: '.cursor/rules/acc/*.mdc', pathMono: true },
  { id: 'kiro', label: 'Kiro', tool: 'kiro', path: '.kiro/steering/acc-*.md', pathMono: true },
  { id: 'agents-md', label: 'AGENTS.md', tool: null, path: 'AGENTS.md (overview mode)', pathMono: true },
  { id: 'claude-code', label: 'Claude Code', tool: 'claude-code', path: 'v.ob_tg_off_t3', pathMono: false },
  { id: 'codex', label: 'Codex', tool: 'codex', path: 'v.ob_tg_off_t3', pathMono: false },
  { id: 'hermes', label: 'Hermes Agent', tool: 'hermes', path: 'v.ob_tg_off_hermes', pathMono: false },
];

/** Last path segment, with trailing separators ignored (both `/` and `\`). */
export function baseName(p: string): string {
  return (
    p
      .replace(/[\\/]+$/, '')
      .split(/[\\/]/)
      .pop() ?? ''
  );
}

export interface CliInput {
  step: number;
  regPath: string;
  wsPath: string;
  dry: boolean;
  /** Ids of the targets that are ticked, in list order. */
  targetIds: string[];
  /** Keys of the tools that were found. */
  toolsFound: string[];
}

/** The commands the wizard would run for the choices so far, one per line. Example commands, never executed. */
export function cliEquivalent(input: CliInput): string {
  const ws = baseName(input.wsPath);
  const initLine = `acc init --registry ${input.regPath}`;
  const chosen = input.targetIds.join(' ');
  const tgtLine = ws && chosen ? `acc target enable ${chosen} --workspace ${ws}` : '';
  const lines: string[][] = [
    ['acc init'],
    ['acc init', `# tools detected: ${input.toolsFound.join(', ') || 'none'}`],
    [initLine],
    [initLine],
    [initLine, tgtLine],
    [initLine, tgtLine, ...(ws && input.dry ? [`acc sync ${ws} --dry-run`] : []), ...(ws ? [`acc sync ${ws}`] : [])],
  ];
  return (lines[input.step] ?? []).filter(Boolean).join('\n');
}
