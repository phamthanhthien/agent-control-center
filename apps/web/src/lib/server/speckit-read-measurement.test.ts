import { describe, expect, it } from 'vitest';
import { measureSpeckitRead, speckitReadChannel, type SpeckitReadMeasurement } from './speckit-read-measurement';

describe('Spec Kit read measurement', () => {
  it('reports aggregate counts on success and failure without publishing data', async () => {
    const events: SpeckitReadMeasurement[] = [];
    const listener = (event: unknown) => events.push(event as SpeckitReadMeasurement);
    speckitReadChannel.subscribe(listener);
    try {
      await expect(
        measureSpeckitRead(async (count) => {
          count.workspaces = 2;
          count.specDirectories = 3;
          return 'private content';
        })
      ).resolves.toBe('private content');
      await expect(
        measureSpeckitRead(async (count) => {
          count.workspaces = 1;
          throw new Error('private error');
        })
      ).rejects.toThrow('private error');
      expect(events).toEqual([
        { operation: 'speckit.read', durationMs: expect.any(Number), workspaces: 2, specDirectories: 3, outcome: 'ok' },
        { operation: 'speckit.read', durationMs: expect.any(Number), workspaces: 1, specDirectories: 0, outcome: 'error' },
      ]);
      expect(JSON.stringify(events)).not.toContain('private');
    } finally {
      speckitReadChannel.unsubscribe(listener);
    }
  });
});
