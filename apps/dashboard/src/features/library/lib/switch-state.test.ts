import { describe, expect, it } from 'vitest';
import type { ResolveTable, SwitchRule } from '@acc/server-client/browser';
import { choiceOf, groupRules, receivingWorkspaces, resultOf, stageChange, storedChoice, switchKey, type StagedSwitches } from './switch-state';

const result = (on: boolean) => ({ on, decidedBy: 'global' as const });
/** global choice -> workspace choice -> result: a workspace choice wins, else the global one, else off. */
const table: ResolveTable = Object.fromEntries(
  (['on', 'off', 'inherit'] as const).map((global) => [
    global,
    Object.fromEntries((['on', 'off', 'inherit'] as const).map((own) => [own, result(own === 'inherit' ? global === 'on' : own === 'on')])),
  ])
) as ResolveTable;

const rule = (patch: Partial<SwitchRule> = {}): SwitchRule => ({
  kind: 'rule',
  id: 'security',
  title: 'Security',
  locked: false,
  defaultOn: true,
  global: 'inherit',
  tableKey: 't',
  workspaces: [
    { id: 'a', choice: 'inherit' },
    { id: 'b', choice: 'off' },
  ],
  description: '',
  sourcePath: 'registry/rules/security.md',
  group: { kind: 'shared' },
  activation: 'always',
  globs: [],
  ...patch,
});
const data = {
  tables: { t: table },
  workspaces: [
    { id: 'a', path: null },
    { id: 'b', path: null },
  ],
};
const none: StagedSwitches = new Map();

describe('staged switches', () => {
  it('reads the stored choice for the global view and for a workspace', () => {
    expect(storedChoice(rule({ global: 'on' }), null)).toBe('on');
    expect(storedChoice(rule(), 'b')).toBe('off');
    expect(storedChoice(rule(), 'unknown')).toBe('inherit');
  });

  it('stages a change and drops it when it goes back to the stored choice', () => {
    const staged = stageChange(none, rule(), 'a', 'on');
    expect(staged.get(switchKey('rule', 'security', 'a'))).toEqual({ kind: 'rule', id: 'security', workspaceId: 'a', state: 'on' });
    expect(choiceOf(rule(), 'a', staged)).toBe('on');
    expect(stageChange(staged, rule(), 'a', 'inherit').size).toBe(0);
    expect(none.size).toBe(0);
  });

  it('resolves a row with the staged choices applied', () => {
    expect(resultOf(data, rule({ global: 'on' }), null, none)?.on).toBe(true);
    expect(resultOf(data, rule({ global: 'on' }), 'b', none)?.on).toBe(false);
    const staged = stageChange(none, rule({ global: 'on' }), 'b', 'on');
    expect(resultOf(data, rule({ global: 'on' }), 'b', staged)?.on).toBe(true);
    expect(resultOf({ tables: {} }, rule(), null, none)).toBeNull();
  });

  it('lists the workspaces that receive a row', () => {
    expect(receivingWorkspaces(data, rule({ global: 'on' }), none)).toEqual(['a']);
    expect(receivingWorkspaces(data, rule({ global: 'on', projectWorkspace: 'b' }), none)).toEqual([]);
  });

  it('groups rules: locked, shared, then repo sets and projects by name', () => {
    const groups = groupRules([
      rule({ id: 'z', title: 'Zed', group: { kind: 'workspace', id: 'proj' } }),
      rule({ id: 'y', title: 'Why', group: { kind: 'repo', name: 'vnm' } }),
      rule({ id: 'b', title: 'Beta', group: { kind: 'shared' } }),
      rule({ id: 'a', title: 'Alpha', group: { kind: 'shared' } }),
      rule({ id: 'l', title: 'Locked', group: { kind: 'locked' } }),
    ]);
    expect(groups.map((group) => group.key)).toEqual(['locked:', 'shared:', 'repo:vnm', 'workspace:proj']);
    expect(groups[1]?.rules.map((item) => item.id)).toEqual(['a', 'b']);
  });
});
