import { describe, expect, it } from 'vitest';
import { countHooks, groupFlowRows, stepperState, switchOrigin, taskPercent, type FlowRowData } from './spec-flow-layout';

function row(partial: Partial<FlowRowData> & Pick<FlowRowData, 'key' | 'kind'>): FlowRowData {
  return {
    label: partial.key,
    enabled: true,
    source: 'implicit',
    status: null,
    observed: [],
    assigned: { agent: null, source: 'none' },
    hasOverride: false,
    ...partial,
  } as FlowRowData;
}

const hook = (side: 'before' | 'after', anchor: 'plan' | 'tasks', ext: string) =>
  row({ key: `hook:${side}:${anchor}:${ext}:speckit.${ext}`, kind: 'hook', side, anchor, extension: ext });

describe('groupFlowRows', () => {
  const rows = [
    row({ key: 'specify', kind: 'core' }),
    row({ key: 'clarify', kind: 'core' }),
    hook('before', 'plan', 'git'),
    row({ key: 'plan', kind: 'core' }),
    hook('after', 'plan', 'review'),
    row({ key: 'workflow:w:gate-1', kind: 'gate', anchor: 'plan' }),
    row({ key: 'tasks', kind: 'core' }),
  ];

  it('nests a before hook under the next core step and an after hook or gate under the previous one', () => {
    const groups = groupFlowRows(rows);
    expect(groups.map((g) => g.core.key)).toEqual(['specify', 'clarify', 'plan', 'tasks']);
    expect(groups[2]?.nested.map((r) => r.kind)).toEqual(['hook', 'hook', 'gate']);
    expect(groups[2]?.nested.map((r) => r.side ?? 'gate')).toEqual(['before', 'after', 'gate']);
    expect(groups[3]?.nested).toEqual([]);
  });

  it('keeps every row exactly once', () => {
    const groups = groupFlowRows(rows);
    expect(groups.reduce((n, g) => n + 1 + g.nested.length, 0)).toBe(rows.length);
  });

  it('joins rows before the first core step to it', () => {
    const groups = groupFlowRows([row({ key: 'workflow:w:a', kind: 'extra' }), row({ key: 'specify', kind: 'core' })]);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.nested.map((r) => r.key)).toEqual(['workflow:w:a']);
  });

  it('counts hooks and workflow steps but not gates', () => {
    const groups = groupFlowRows(rows);
    expect(groups.map(countHooks)).toEqual([0, 0, 2, 0]);
  });
});

describe('stepperState', () => {
  it('ranks off over done over running over next', () => {
    expect(stepperState(row({ key: 'a', kind: 'core', enabled: false, status: 'done' }), 'a')).toBe('off');
    expect(stepperState(row({ key: 'a', kind: 'core', status: 'done' }), 'a')).toBe('done');
    expect(stepperState(row({ key: 'a', kind: 'core', status: 'running' }), 'a')).toBe('running');
    expect(stepperState(row({ key: 'a', kind: 'core', status: 'not_started' }), 'a')).toBe('next');
    expect(stepperState(row({ key: 'b', kind: 'core', status: 'not_started' }), 'a')).toBe('todo');
  });
});

describe('switchOrigin', () => {
  it('names where the value comes from', () => {
    expect(switchOrigin({ enabled: true, source: 'implicit' })).toBe('on (not set)');
    expect(switchOrigin({ enabled: true, source: 'default' })).toBe('on (default)');
    expect(switchOrigin({ enabled: false, source: 'override' })).toBe('off (this spec)');
  });
});

describe('taskPercent', () => {
  it('rounds and clamps, and is 0 without tasks', () => {
    expect(taskPercent(1, 3)).toBe(33);
    expect(taskPercent(5, 3)).toBe(100);
    expect(taskPercent(0, 0)).toBe(0);
  });
});
