import { describe, expect, it } from 'vitest';
import { baseName, cliEquivalent, STEP_KEYS, TARGETS } from './onboarding';

const base = { step: 0, regPath: '~/acc/registry', wsPath: '~/work/my-repo', dry: true, targetIds: ['cursor', 'kiro'], toolsFound: ['kiro'] };

describe('baseName', () => {
  it('takes the last segment of either kind of path', () => {
    expect(baseName('~/work/my-repo')).toBe('my-repo');
    expect(baseName('C:\\work\\repo\\')).toBe('repo');
    expect(baseName('')).toBe('');
  });
});

describe('cliEquivalent', () => {
  it('shows plain init for the first two steps, with the tools found on step 2', () => {
    expect(cliEquivalent({ ...base, step: 0 })).toBe('acc init');
    expect(cliEquivalent({ ...base, step: 1 })).toBe('acc init\n# tools detected: kiro');
    expect(cliEquivalent({ ...base, step: 1, toolsFound: [] })).toBe('acc init\n# tools detected: none');
  });

  it('points init at the registry from step 3', () => {
    expect(cliEquivalent({ ...base, step: 2 })).toBe('acc init --registry ~/acc/registry');
    expect(cliEquivalent({ ...base, step: 3 })).toBe('acc init --registry ~/acc/registry');
  });

  it('adds the target command once there is a workspace and a target', () => {
    expect(cliEquivalent({ ...base, step: 4 })).toBe('acc init --registry ~/acc/registry\nacc target enable cursor kiro --workspace my-repo');
    expect(cliEquivalent({ ...base, step: 4, targetIds: [] })).toBe('acc init --registry ~/acc/registry');
    expect(cliEquivalent({ ...base, step: 4, wsPath: '' })).toBe('acc init --registry ~/acc/registry');
  });

  it('adds the dry run and the sync on the last step', () => {
    expect(cliEquivalent({ ...base, step: 5 }).split('\n')).toEqual([
      'acc init --registry ~/acc/registry',
      'acc target enable cursor kiro --workspace my-repo',
      'acc sync my-repo --dry-run',
      'acc sync my-repo',
    ]);
    expect(cliEquivalent({ ...base, step: 5, dry: false }).split('\n')).toEqual([
      'acc init --registry ~/acc/registry',
      'acc target enable cursor kiro --workspace my-repo',
      'acc sync my-repo',
    ]);
    expect(cliEquivalent({ ...base, step: 5, wsPath: '' })).toBe('acc init --registry ~/acc/registry');
  });

  it('is empty for a step that does not exist', () => {
    expect(cliEquivalent({ ...base, step: 9 })).toBe('');
  });
});

describe('wizard constants', () => {
  it('has six steps and six targets', () => {
    expect(STEP_KEYS).toHaveLength(6);
    expect(TARGETS.map((t) => t.id)).toEqual(['cursor', 'kiro', 'agents-md', 'claude-code', 'codex', 'hermes']);
  });
});
