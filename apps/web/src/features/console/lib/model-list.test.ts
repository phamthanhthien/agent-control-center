import { describe, expect, it } from 'vitest';
import { mergeModels } from './model-list';

describe('mergeModels', () => {
  it('lists the probed models first, then older ones, without duplicates', () => {
    expect(mergeModels(['a', 'b'], ['b', 'z'])).toEqual(['a', 'b', 'z']);
    expect(mergeModels([], ['z'])).toEqual(['z']);
  });
});
