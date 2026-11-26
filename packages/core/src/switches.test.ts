import { describe, expect, it } from 'vitest';
import { lintSwitches, resolveArtifactState, type ArtifactSwitch } from './switches.js';

const rule = { kind: 'rule' as const, id: 'docs-english' };
const sw = (state: 'on' | 'off', workspaceId: string | null, id = 'docs-english', kind: 'rule' | 'skill' = 'rule'): ArtifactSwitch => ({
  kind,
  artifactId: id,
  workspaceId,
  state,
});

describe('resolveArtifactState', () => {
  it('uses the default when nothing is stored', () => {
    expect(resolveArtifactState(rule, 'a', [])).toEqual({ on: true, decidedBy: 'default' });
    expect(resolveArtifactState({ ...rule, enabled: false }, 'a', [])).toEqual({ on: false, decidedBy: 'default' });
    expect(resolveArtifactState(rule, null, [])).toEqual({ on: true, decidedBy: 'default' });
  });
  it('lets the global switch beat the default', () => {
    expect(resolveArtifactState(rule, 'a', [sw('off', null)])).toEqual({ on: false, decidedBy: 'global' });
    expect(resolveArtifactState({ ...rule, enabled: false }, null, [sw('on', null)])).toEqual({ on: true, decidedBy: 'global' });
  });
  it('lets the repo switch beat the global switch, in both directions', () => {
    expect(resolveArtifactState(rule, 'a', [sw('off', null), sw('on', 'a')])).toEqual({ on: true, decidedBy: 'workspace' });
    expect(resolveArtifactState(rule, 'a', [sw('on', null), sw('off', 'a')])).toEqual({ on: false, decidedBy: 'workspace' });
  });
  it('ignores switches of other repos, other ids and other kinds', () => {
    const others = [sw('off', 'b'), sw('off', null, 'other'), sw('off', null, 'docs-english', 'skill')];
    expect(resolveArtifactState(rule, 'a', others)).toEqual({ on: true, decidedBy: 'default' });
  });
  it('ignores a repo switch in the global view', () => {
    expect(resolveArtifactState(rule, null, [sw('off', 'a')])).toEqual({ on: true, decidedBy: 'default' });
  });
  it('keeps locked rules on whatever the switches say', () => {
    expect(resolveArtifactState({ ...rule, locked: true }, 'a', [sw('off', null), sw('off', 'a')])).toEqual({ on: true, decidedBy: 'locked' });
    expect(resolveArtifactState({ ...rule, locked: true, enabled: false }, 'a', [])).toEqual({ on: true, decidedBy: 'locked' });
  });
  it('treats skills like rules', () => {
    expect(resolveArtifactState({ kind: 'skill', id: 'daily-report' }, 'a', [sw('off', 'a', 'daily-report', 'skill')])).toEqual({
      on: false,
      decidedBy: 'workspace',
    });
  });
});

describe('lintSwitches', () => {
  const known = {
    rules: [
      { id: 'docs-english', locked: false },
      { id: 'acc-bootstrap', locked: true },
    ],
    skills: [{ id: 'daily-report' }],
    workspaceIds: ['a'],
  };
  it('accepts valid switches', () => {
    expect(lintSwitches([sw('off', 'a'), sw('on', null)], known)).toEqual([]);
  });
  it('reports orphans with the removal command', () => {
    const issues = lintSwitches([sw('off', 'a', 'gone'), sw('off', 'zzz'), sw('off', null, 'gone', 'skill')], known);
    expect(issues.map((issue) => issue.message)).toEqual([
      expect.stringContaining('acc rule inherit gone --workspace a'),
      expect.stringContaining('acc rule inherit docs-english --workspace zzz'),
      expect.stringContaining('acc skill inherit gone'),
    ]);
  });
  it('reports an off switch on a locked rule', () => {
    expect(lintSwitches([sw('off', 'a', 'acc-bootstrap')], known)[0]?.message).toContain('locked');
    expect(lintSwitches([sw('on', 'a', 'acc-bootstrap')], known)).toEqual([]);
  });
});
