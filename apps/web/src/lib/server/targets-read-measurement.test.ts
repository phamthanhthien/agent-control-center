import { describe, expect, it } from 'vitest';
import { measureTargetsRead, targetsReadChannel, type TargetsReadMeasurement } from './targets-read-measurement';

describe('Targets read measurement', () => {
  it('reports aggregate counts on success and failure without publishing data', async () => {
    const events: TargetsReadMeasurement[] = [];
    const listener = (event: unknown) => events.push(event as TargetsReadMeasurement);
    targetsReadChannel.subscribe(listener);
    try {
      await expect(
        measureTargetsRead(async (count) => {
          count.databaseConnections += 1;
          count.adapterInspections += 2;
          return 'private content';
        })
      ).resolves.toBe('private content');
      await expect(
        measureTargetsRead(async (count) => {
          count.adapterInspections += 1;
          throw new Error('private error');
        })
      ).rejects.toThrow('private error');
      expect(events).toEqual([
        { operation: 'targets.read', durationMs: expect.any(Number), databaseConnections: 1, adapterInspections: 2, outcome: 'ok' },
        { operation: 'targets.read', durationMs: expect.any(Number), databaseConnections: 0, adapterInspections: 1, outcome: 'error' },
      ]);
      expect(JSON.stringify(events)).not.toContain('private');
    } finally {
      targetsReadChannel.unsubscribe(listener);
    }
  });
});
