import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { MergePlan } from '@/features/workspaces/lib/actions';
import type { MergeTarget } from '@/features/workspaces/lib/actions';
import { MERGE_DICT, type MergeKey } from '@/features/workspaces/lib/dict';
import { activeConflicts, canStart, initialMerge, mergeReducer, toInput, type MergeEvent, type MergeState } from './merge-flow';
import { MergeView, type MergeT } from './MergeView';

vi.mock('@/hooks/usePrefs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/usePrefs')>()),
  usePrefsState: () => [{ redact: false, locale: 'en' }, () => undefined],
}));

const targets: MergeTarget[] = [
  { id: 'other', path: '/w/other', pathMissing: false, disabled: false, suggestion: null },
  { id: 'shop', path: '/w/new/shop', pathMissing: false, disabled: false, suggestion: 'name' },
];

function plan(overrides: Partial<MergePlan> = {}): MergePlan {
  const ids = ['memories', 'profile', 'handoffs', 'sessions', 'drift', 'history', 'switches', 'speckit'] as const;
  const counts: Record<string, number> = { memories: 4, profile: 2, handoffs: 3, sessions: 7, drift: 0, history: 5, switches: 1, speckit: 0 };
  return {
    from: 'shop-old',
    to: 'shop',
    fromPath: '/w/old/shop',
    toPath: '/w/new/shop',
    categories: ids.map((id) => ({ id, count: counts[id]!, detail: { [id]: counts[id]! } })),
    conflicts: [{ key: 'profile', category: 'profile', count: 1 }],
    dropped: [{ table: 'managed_files', rows: 3, reason: 'x' }],
    pathRewrite: { from: '/w/old/shop', to: '/w/new/shop' },
    ...overrides,
  };
}

/** English copy, `{x}` filled, the way `useMerge` does it. */
const t: MergeT = (key: MergeKey, vars = {}) => MERGE_DICT[key].en.replace(/\{(\w+)\}/g, (_m, name: string) => String(vars[name] ?? ''));

function run(events: MergeEvent[], from = 'shop-old'): MergeState {
  return events.reduce(mergeReducer, initialMerge(from));
}

const planned = (): MergeState =>
  run([
    { type: 'targets', targets },
    { type: 'plan', plan: plan(), backupFolder: '/home/me/.acc/backup' },
  ]);

function render(state: MergeState): string {
  return renderToStaticMarkup(
    createElement(MergeView, {
      heading: createElement('h2', null, 'Merge'),
      state,
      dispatch: () => undefined,
      t,
      onPlan: () => undefined,
      onGo: () => undefined,
      onClose: () => undefined,
    })
  );
}

describe('merge dialog state', () => {
  it('preselects the suggested target', () => {
    const state = run([{ type: 'targets', targets }]);
    expect(state.target).toBe('shop');
    expect(state.step).toBe('target');
  });

  it('ticks every category after the plan and asks only about the conflict that exists', () => {
    const state = planned();
    expect(state.step).toBe('data');
    expect(state.picked).toHaveLength(8);
    expect(state.sides).toEqual({ profile: 'target' });
    expect(canStart(state)).toBe(true);
  });

  it('selects none, all, and one category at a time', () => {
    let state = mergeReducer(planned(), { type: 'none' });
    expect(state.picked).toEqual([]);
    expect(canStart(state)).toBe(false);
    state = mergeReducer(state, { type: 'toggle', category: 'memories' });
    expect(state.picked).toEqual(['memories']);
    state = mergeReducer(state, { type: 'all' });
    expect(state.picked).toHaveLength(8);
    state = mergeReducer(state, { type: 'toggle', category: 'memories' });
    expect(state.picked).not.toContain('memories');
  });

  it('turns a conflict into useSource only when its category is ticked and the old side is chosen', () => {
    let state = mergeReducer(planned(), { type: 'side', key: 'profile', side: 'source' });
    expect(toInput(state).useSource).toEqual(['profile']);
    state = mergeReducer(state, { type: 'toggle', category: 'profile' });
    expect(activeConflicts(state)).toEqual([]);
    expect(toInput(state).useSource).toEqual([]);
  });

  it('builds the action input: disable by default, remove only after the person confirms', () => {
    let state = planned();
    expect(toInput(state)).toMatchObject({ from: 'shop-old', to: 'shop', disableSource: true, removeSource: false });
    state = mergeReducer(state, { type: 'after', after: 'remove' });
    expect(canStart(state)).toBe(false);
    state = mergeReducer(state, { type: 'understood', value: true });
    expect(canStart(state)).toBe(true);
    expect(toInput(state)).toMatchObject({ disableSource: true, removeSource: true });
    state = mergeReducer(state, { type: 'after', after: 'keep' });
    expect(toInput(state)).toMatchObject({ disableSource: false, removeSource: false });
  });

  it('walks review, running, done and returns to confirm on a failure', () => {
    let state = mergeReducer(planned(), { type: 'review' });
    expect(state.step).toBe('confirm');
    state = mergeReducer(state, { type: 'start' });
    expect(state.step).toBe('running');
    state = mergeReducer(state, { type: 'fail', message: 'boom' });
    expect(state).toMatchObject({ step: 'confirm', error: 'boom' });
    state = mergeReducer(mergeReducer(state, { type: 'start' }), {
      type: 'done',
      summary: {
        moved: { memories: 4 },
        folded: 1,
        rewritten: 2,
        backup: '/home/me/.acc/backup/acc.db.before-workspace-merge-x',
        disabledSource: true,
        removed: false,
        purgeAfter: null,
      },
    });
    expect(state.step).toBe('done');
    expect(mergeReducer(planned(), { type: 'back' }).step).toBe('target');
  });
});

describe('merge dialog markup', () => {
  it('lists the targets with the suggested one tagged', () => {
    const html = render(run([{ type: 'targets', targets }]));
    expect(html).toContain('data-testid="merge-target"');
    expect(html).toContain('same repo name');
    expect(html).toContain('/w/new/shop');
  });

  it('shows every category with its count, ticked, and the conflict choice inline', () => {
    const html = render(planned());
    for (const label of [
      'Memories',
      'Profile and content settings',
      'Handoffs',
      'Session history',
      'Drift history',
      'Sync and MCP history',
      'Rule, skill and tool choices',
      'Spec Kit settings',
    ])
      expect(html).toContain(label);
    expect(html).toContain('4 to move');
    expect(html).toContain('nothing to move');
    expect((html.match(/data-category=/g) ?? []).length).toBe(8);
    expect(html).toContain('data-testid="merge-conflicts"');
    expect(html).toContain('Project profile');
    expect(html).toContain('Select all');
    expect(html).toContain('Select none');
    expect(html).toContain('Turn the old workspace off (recommended)');
    expect(html).toContain('managed_files 3');
  });

  it('hides the conflict box when its category is unticked', () => {
    const html = render(mergeReducer(planned(), { type: 'toggle', category: 'profile' }));
    expect(html).not.toContain('data-testid="merge-conflicts"');
  });

  it('names the backup folder on the confirm step and the progress while running', () => {
    const confirm = render(mergeReducer(planned(), { type: 'review' }));
    expect(confirm).toContain('/home/me/.acc/backup');
    expect(confirm).toContain('data-testid="merge-backup-folder"');
    expect(confirm).not.toContain('merge-running');
    const running = render(mergeReducer(mergeReducer(planned(), { type: 'review' }), { type: 'start' }));
    expect(running).toContain('data-testid="merge-running"');
    expect(running).toContain('Backing up and merging');
  });

  it('asks for an explicit acknowledgement before deleting the old workspace', () => {
    const state = mergeReducer(mergeReducer(planned(), { type: 'after', after: 'remove' }), { type: 'review' });
    const html = render(state);
    expect(html).toContain('I understand that shop-old will be deleted');
    expect(html).toContain('Merge and delete shop-old');
  });

  it('shows the summary and the backup path when done', () => {
    const state = mergeReducer(mergeReducer(planned(), { type: 'start' }), {
      type: 'done',
      summary: {
        moved: { memories: 4, sessions: 7 },
        folded: 2,
        rewritten: 9,
        backup: '/home/me/.acc/backup/acc.db.before-workspace-merge-x',
        disabledSource: true,
        removed: false,
        purgeAfter: null,
      },
    });
    const html = render(state);
    expect(html).toContain('Merged shop-old into shop');
    expect(html).toContain('/home/me/.acc/backup/acc.db.before-workspace-merge-x');
    expect(html).toContain('2 memories already existed');
    expect(html).toContain('9 stored paths were rewritten');
    expect(html).toContain('shop-old is turned off');
  });

  it('has Vietnamese copy for every key', () => {
    for (const [key, text] of Object.entries(MERGE_DICT)) {
      expect(text.vi, key).not.toBe('');
      expect([...text.en.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort(), key).toEqual([...text.vi.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort());
    }
  });
});
