import type { SpecFlowPageData } from '@/features/library/server/speckit-flow';

/* Pure layout helpers of the spec screen: which rows hang under which core step, and what each step shows in the stepper. */

export type FlowRowData = SpecFlowPageData['flow']['rows'][number];
export type StepperState = 'done' | 'running' | 'next' | 'off' | 'todo';

export interface StepGroup {
  /** The core step this group is built around. */
  core: FlowRowData;
  /** Hooks, workflow steps and gates nested under the step, in flow order. */
  nested: FlowRowData[];
}

/**
 * Rows arrive in flow order: before hooks, the core step, after hooks, then the workflow steps and gates that follow it.
 * Every non-core row joins the next core step when it comes before one (a `before` hook) and the previous core step
 * otherwise, so each hook sits under the step it hangs on. Rows before the first core step join the first one.
 */
export function groupFlowRows(rows: readonly FlowRowData[]): StepGroup[] {
  const groups: StepGroup[] = [];
  let pending: FlowRowData[] = [];
  for (const row of rows) {
    if (row.kind === 'core') {
      groups.push({ core: row, nested: pending });
      pending = [];
      continue;
    }
    const before = row.kind === 'hook' && row.side === 'before';
    const last = groups[groups.length - 1];
    if (before || !last) pending.push(row);
    else last.nested.push(row);
  }
  // Rows with no core step at all (no flow) are dropped: the page shows only the fixed steps.
  return groups;
}

/** Hooks and workflow steps of a group, without the gates. Gates are approvals, not something to switch. */
export function countHooks(group: StepGroup): number {
  return group.nested.filter((row) => row.kind !== 'gate').length;
}

export function stepperState(row: FlowRowData, nextRequired: string | null): StepperState {
  if (!row.enabled) return 'off';
  if (row.status === 'done') return 'done';
  if (row.status === 'running') return 'running';
  if (row.key === nextRequired) return 'next';
  return 'todo';
}

/** `on (this spec)`, `on (default)` or `on (not set)`: where the switch value comes from. */
export function switchOrigin(row: Pick<FlowRowData, 'enabled' | 'source'>): string {
  const where = row.source === 'override' ? 'this spec' : row.source === 'default' ? 'default' : 'not set';
  return `${row.enabled ? 'on' : 'off'} (${where})`;
}

/** Share of tasks done, 0 to 100. A spec with no tasks yet counts as 0. */
export function taskPercent(done: number, total: number): number {
  return total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
}
