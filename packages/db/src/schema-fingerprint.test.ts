import { describe, expect, it } from 'vitest';
import { schemaDefinitionFingerprint } from './index.js';

describe('schema definition fingerprint', () => {
  it('returns a stable, nonempty identity for the bundled definitions', () => {
    const fingerprint = schemaDefinitionFingerprint();
    expect(fingerprint).toMatch(/^[a-f0-9]{64}$/);
    expect(schemaDefinitionFingerprint()).toBe(fingerprint);
  });
});
