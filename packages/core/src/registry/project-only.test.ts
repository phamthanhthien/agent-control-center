import { describe, expect, it } from 'vitest';
import { hiddenByProjectOnly, keptMemoryIds, parseStoredKeep, resolveKeep, serializeKeep, type ProjectOnlySetting } from './project-only.js';

const catalog = { rules: ['commit-rules', 'shared'], skills: ['daily-report', 'shared'], prompts: ['plan-review'] };
const on = (keep: ProjectOnlySetting['keep'] = []): ProjectOnlySetting => ({ on: true, keep });

describe('hiddenByProjectOnly', () => {
  it('hides nothing while the mode is off', () => {
    expect(hiddenByProjectOnly({ kind: 'rule', id: 'x' }, { on: false, keep: [] })).toBe(false);
  });
  it('hides global rules, skills and prompts', () => {
    for (const kind of ['rule', 'skill', 'prompt'] as const) expect(hiddenByProjectOnly({ kind, id: 'x' }, on())).toBe(true);
  });
  it('keeps project rules, repo-owned skills and locked rules', () => {
    expect(hiddenByProjectOnly({ kind: 'rule', id: 'x', projectWorkspace: 'app' }, on())).toBe(false);
    expect(hiddenByProjectOnly({ kind: 'skill', id: 'x', repoOwned: true }, on())).toBe(false);
    expect(hiddenByProjectOnly({ kind: 'rule', id: 'x', locked: true }, on())).toBe(false);
  });
  it('keeps what is on the allowlist, by kind', () => {
    const setting = on([{ kind: 'rule', id: 'commit-rules' }]);
    expect(hiddenByProjectOnly({ kind: 'rule', id: 'commit-rules' }, setting)).toBe(false);
    expect(hiddenByProjectOnly({ kind: 'skill', id: 'commit-rules' }, setting)).toBe(true);
    expect(hiddenByProjectOnly({ kind: 'rule', id: 'other' }, setting)).toBe(true);
  });
});

describe('resolveKeep', () => {
  it('matches a bare name to every kind that has it', () => {
    expect(resolveKeep(['shared'], catalog).keep).toEqual([
      { kind: 'rule', id: 'shared' },
      { kind: 'skill', id: 'shared' },
    ]);
  });
  it('honours a kind prefix and reports unknown names', () => {
    const result = resolveKeep(['skill:shared', 'rule:nope', 'typo', 'memory:01ABC'], catalog);
    expect(result.keep).toEqual([
      { kind: 'skill', id: 'shared' },
      { kind: 'memory', id: '01ABC' },
    ]);
    expect(result.unknown).toEqual(['rule:nope', 'typo']);
  });
  it('drops duplicates', () => {
    expect(resolveKeep(['commit-rules', 'rule:commit-rules'], catalog).keep).toHaveLength(1);
  });
});

describe('stored form', () => {
  it('round-trips sorted and ignores junk', () => {
    const keep = [
      { kind: 'skill' as const, id: 'b' },
      { kind: 'rule' as const, id: 'a' },
      { kind: 'rule' as const, id: 'a' },
    ];
    expect(serializeKeep(keep)).toEqual(['rule:a', 'skill:b']);
    expect(parseStoredKeep(['rule:a', 'skill:b', 'bogus', 'x:y', 5, ':z'])).toEqual([
      { kind: 'rule', id: 'a' },
      { kind: 'skill', id: 'b' },
    ]);
    expect(parseStoredKeep('nope')).toEqual([]);
  });
  it('lists kept memory ids', () => {
    expect(
      keptMemoryIds(
        on([
          { kind: 'memory', id: 'm1' },
          { kind: 'rule', id: 'r' },
        ])
      )
    ).toEqual(['m1']);
  });
});
