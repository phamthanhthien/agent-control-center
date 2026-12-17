import { describe, expect, it } from 'vitest';
import { parseLimits } from './budget-limits';

describe('budget limit fields', () => {
  it('take whole numbers from 0 to 10,000,000 only', () => {
    expect(parseLimits({ rules: ' 5000 ', skills: '0', total: '10000000', bundleSkills: '12' })).toEqual({
      rules: 5000,
      skills: 0,
      total: 10_000_000,
      bundleSkills: 12,
    });
    expect(parseLimits({ rules: '1.5', skills: '0', total: '1', bundleSkills: '1' })).toBeNull();
    expect(parseLimits({ rules: '-1', skills: '0', total: '1', bundleSkills: '1' })).toBeNull();
    expect(parseLimits({ rules: '10000001', skills: '0', total: '1', bundleSkills: '1' })).toBeNull();
  });
});
