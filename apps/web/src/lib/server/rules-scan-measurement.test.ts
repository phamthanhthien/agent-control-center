import { describe, expect, it } from 'vitest';
import { measureRulesScan, rulesScanChannel, type RulesScanMeasurement } from './rules-scan-measurement';

describe('rules scan measurement', () => {
  it('reports counts and outcome without paths, contents or errors', () => {
    const events: RulesScanMeasurement[] = [];
    const listener = (event: unknown) => events.push(event as RulesScanMeasurement);
    rulesScanChannel.subscribe(listener);
    try {
      expect(
        measureRulesScan((count) => {
          count.directories++;
          count.filesRead += 2;
          return 'private';
        })
      ).toBe('private');
      expect(events[0]).toEqual({ operation: 'rules.scan', durationMs: expect.any(Number), directories: 1, filesRead: 2, outcome: 'ok' });
      expect(() =>
        measureRulesScan(() => {
          throw new Error('private');
        })
      ).toThrow('private');
      expect(events[1]).toMatchObject({ directories: 0, filesRead: 0, outcome: 'error' });
      expect(JSON.stringify(events)).not.toContain('private');
    } finally {
      rulesScanChannel.unsubscribe(listener);
    }
  });
});
