import { describe, expect, it } from 'vitest';
import { matchedByLabel } from './home-match';

describe('how a workspace matched', () => {
  it('has words for the three ways and leaves an unknown one to the caller', () => {
    expect(matchedByLabel('remote')).toBe('v.hm_by_remote');
    expect(matchedByLabel('folder')).toBe('v.hm_by_folder');
    expect(matchedByLabel('manual')).toBe('v.hm_by_manual');
    expect(matchedByLabel('dowsing')).toBeNull();
    expect(matchedByLabel('toString')).toBeNull();
  });
});
