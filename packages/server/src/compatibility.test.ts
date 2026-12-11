import { describe, expect, it } from 'vitest';
import { assertCompatibleServer } from './compatibility.js';
import { createContainer } from './container.js';

describe('server compatibility', () => {
  const health = createContainer({ home: 'test-home', schemaVersion: '1', appVersion: '1' }).health;
  it('accepts a matching identity and rejects each mismatch', () => {
    expect(() => assertCompatibleServer(health, health)).not.toThrow();
    for (const field of ['apiVersion', 'schemaVersion', 'appVersion', 'homeId'] as const) {
      expect(() => assertCompatibleServer({ ...health, [field]: 'different' }, health)).toThrow(field);
      expect(() => assertCompatibleServer({ ...health, [field]: 1 }, health)).toThrow(field);
    }
    expect(() => assertCompatibleServer({ ...health, instanceId: '' }, health)).toThrow('instanceId');
    expect(() => assertCompatibleServer({ ...health, instanceId: 123 }, health)).toThrow('instanceId');
  });

  it('rejects malformed health identities', () => {
    for (const value of [null, [], 'health', 42]) {
      expect(() => assertCompatibleServer(value, health)).toThrow('Invalid local server health identity');
    }
  });
});
