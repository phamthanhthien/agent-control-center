import type { SpeckitConstitution, SpeckitData, SpeckitSpecRow } from '@/services/api/integrations-types';

/** Same order as the dots of `SpeckitSpecRow.phases` (`SPEC_STAGES` of @acc/core). */
export const SPEC_STAGES = ['specify', 'clarify', 'plan', 'tasks', 'implement', 'converge', 'done'] as const;
export type SpecStage = (typeof SPEC_STAGES)[number];

/** The stage a spec is in: the one running, else the first not started after the last one done; `done` when all are. */
export function currentStage(phases: SpeckitSpecRow['phases']): SpecStage {
  const running = phases.indexOf('r');
  if (running >= 0) return SPEC_STAGES[running] ?? 'specify';
  const lastDone = phases.lastIndexOf('d');
  if (lastDone < 0) return 'specify';
  return SPEC_STAGES[Math.min(lastDone + 1, SPEC_STAGES.length - 1)] ?? 'done';
}

/** Share of tasks done, 0 to 100; 0 when the spec has no task list yet. */
export function taskPercent(done: number, total: number): number {
  return total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
}

/** The specs of one workspace (all of them without an id). */
export function specsOf(data: Pick<SpeckitData, 'specs'>, workspace?: string): SpeckitSpecRow[] {
  return workspace ? data.specs.filter((spec) => spec.workspace === workspace) : data.specs;
}

/** How many workspaces have a constitution, and how many have none (the KPI on the page). */
export function constitutionCounts(constitutions: SpeckitConstitution[]): { present: number; none: number } {
  return {
    present: constitutions.filter((c) => c.status === 'present').length,
    none: constitutions.filter((c) => c.status === 'none').length,
  };
}

/** Spec Kit prints the CLI as `specify 0.4.1`; the card shows the number. */
export const specifyNumber = (version: string | null): string | null => (version ? version.replace(/^specify\s+/i, '') : null);
