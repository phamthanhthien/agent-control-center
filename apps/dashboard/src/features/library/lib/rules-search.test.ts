import { describe, expect, it } from 'vitest';
import { rulesSearchSchema } from './rules-search';

describe('rulesSearchSchema', () => {
  it('keeps the audit tab and drops everything else', () => {
    expect(rulesSearchSchema.parse({ tab: 'audit' })).toEqual({ tab: 'audit' });
    expect(rulesSearchSchema.parse({})).toEqual({});
    expect(rulesSearchSchema.parse({ tab: 'rules' })).toEqual({});
    expect(rulesSearchSchema.parse({ tab: 3 })).toEqual({});
  });
});
