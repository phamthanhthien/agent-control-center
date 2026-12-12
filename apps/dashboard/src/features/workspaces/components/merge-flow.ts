import type { MergeCategory, MergeConflictKey, MergePlan } from '@/features/workspaces/lib/actions';
import type { MergeTarget } from '@/features/workspaces/lib/actions';
import type { MergeInput, MergeSummary } from '@/features/workspaces/lib/actions';

/*
 * State of the Merge into... dialog, as a reducer so the flow can be tested without a browser. Steps:
 * target -> data -> confirm -> running -> done (or `error`, which goes back to confirm).
 */

export type MergeStep = 'target' | 'data' | 'confirm' | 'running' | 'done';
export type After = 'keep' | 'disable' | 'remove';
export type Side = 'target' | 'source';

export interface MergeState {
  step: MergeStep;
  from: string;
  /** Null while targets are loading; empty when there is nothing to merge into. */
  targets: MergeTarget[] | null;
  target: string | null;
  plan: MergePlan | null;
  /** The folder the database copy goes to, as the server reports it. */
  backupFolder: string | null;
  /** Categories that are ticked. */
  picked: MergeCategory[];
  /** Which side stays for each conflict the plan lists. */
  sides: Partial<Record<MergeConflictKey, Side>>;
  after: After;
  /** The person ticked "I understand" for deleting the old workspace. */
  understood: boolean;
  summary: MergeSummary | null;
  error: string | null;
  /** True while a plan is being read. */
  loading: boolean;
}

export type MergeEvent =
  | { type: 'targets'; targets: MergeTarget[] }
  | { type: 'choose'; target: string }
  | { type: 'plan-start' }
  | { type: 'plan'; plan: MergePlan; backupFolder: string }
  | { type: 'toggle'; category: MergeCategory }
  | { type: 'all' }
  | { type: 'none' }
  | { type: 'side'; key: MergeConflictKey; side: Side }
  | { type: 'after'; after: After }
  | { type: 'understood'; value: boolean }
  | { type: 'review' }
  | { type: 'back' }
  | { type: 'start' }
  | { type: 'done'; summary: MergeSummary }
  | { type: 'fail'; message: string };

export function initialMerge(from: string): MergeState {
  return {
    step: 'target',
    from,
    targets: null,
    target: null,
    plan: null,
    backupFolder: null,
    picked: [],
    sides: {},
    after: 'disable',
    understood: false,
    summary: null,
    error: null,
    loading: false,
  };
}

/** Every category of the plan: the ones with nothing to move are listed too, and ticking them is harmless. */
export function everyCategory(plan: MergePlan): MergeCategory[] {
  return plan.categories.map((category) => category.id);
}

/** The first target to preselect: the suggested one, else nothing. */
export function suggestedTarget(targets: MergeTarget[]): string | null {
  return targets.find((target) => target.suggestion !== null)?.id ?? null;
}

export function mergeReducer(state: MergeState, event: MergeEvent): MergeState {
  switch (event.type) {
    case 'targets':
      return { ...state, targets: event.targets, target: state.target ?? suggestedTarget(event.targets) ?? event.targets[0]?.id ?? null };
    case 'choose':
      return { ...state, target: event.target, plan: null, picked: [], sides: {}, error: null };
    case 'plan-start':
      return { ...state, loading: true, error: null };
    case 'plan': {
      // Everything starts ticked; a conflict starts on the target's side.
      const sides: MergeState['sides'] = {};
      for (const conflict of event.plan.conflicts) sides[conflict.key] = 'target';
      return {
        ...state,
        loading: false,
        plan: event.plan,
        backupFolder: event.backupFolder,
        picked: everyCategory(event.plan),
        sides,
        step: 'data',
        error: null,
      };
    }
    case 'toggle': {
      const has = state.picked.includes(event.category);
      return { ...state, picked: has ? state.picked.filter((id) => id !== event.category) : [...state.picked, event.category] };
    }
    case 'all':
      return { ...state, picked: state.plan ? everyCategory(state.plan) : [] };
    case 'none':
      return { ...state, picked: [] };
    case 'side':
      return { ...state, sides: { ...state.sides, [event.key]: event.side } };
    case 'after':
      return { ...state, after: event.after, understood: false };
    case 'understood':
      return { ...state, understood: event.value };
    case 'review':
      return { ...state, step: 'confirm', error: null };
    case 'back':
      return { ...state, step: state.step === 'confirm' ? 'data' : 'target', error: null, loading: false };
    case 'start':
      return { ...state, step: 'running', error: null };
    case 'done':
      return { ...state, step: 'done', summary: event.summary };
    case 'fail':
      return { ...state, step: state.step === 'running' ? 'confirm' : state.step, loading: false, error: event.message };
  }
}

/** Conflicts of picked categories only: a conflict in an unticked category is not asked about. */
export function activeConflicts(state: MergeState): MergePlan['conflicts'] {
  return state.plan ? state.plan.conflicts.filter((conflict) => state.picked.includes(conflict.category)) : [];
}

/** Whether the confirm button may be pressed. */
export function canStart(state: MergeState): boolean {
  if (!state.target || !state.plan) return false;
  if (state.after === 'remove') return state.understood;
  return state.picked.length > 0;
}

/** The input of the server action, built from the state. */
export function toInput(state: MergeState): MergeInput {
  return {
    from: state.from,
    to: state.target ?? '',
    categories: state.picked,
    useSource: activeConflicts(state)
      .filter((conflict) => state.sides[conflict.key] === 'source')
      .map((conflict) => conflict.key),
    disableSource: state.after !== 'keep',
    removeSource: state.after === 'remove',
  };
}
