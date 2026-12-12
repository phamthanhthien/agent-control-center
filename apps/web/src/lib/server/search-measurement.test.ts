import { describe, expect, it } from 'vitest';
import { measureSearchRead, searchReadChannel, type SearchReadMeasurement } from './search-measurement';

describe('search read measurement', () => {
  it('reports counts and outcome without exposing results or errors', async () => {
    const events: SearchReadMeasurement[] = [];
    const listener = (event: unknown) => events.push(event as SearchReadMeasurement);
    searchReadChannel.subscribe(listener);
    try {
      expect(
        await measureSearchRead(async (count) => {
          count.registryAttempts++;
          count.registryFailures++;
          return 'private result';
        })
      ).toBe('private result');
      await expect(
        measureSearchRead(async () => {
          throw new Error('private error');
        })
      ).rejects.toThrow('private error');
      expect(events[0]).toEqual({ operation: 'search.read', durationMs: expect.any(Number), registryAttempts: 1, registryFailures: 1, outcome: 'ok' });
      expect(events[0].durationMs).toBeGreaterThanOrEqual(0);
      expect(events[1]).toMatchObject({ operation: 'search.read', registryAttempts: 0, registryFailures: 0, outcome: 'error' });
      expect(JSON.stringify(events)).not.toContain('private');
    } finally {
      searchReadChannel.unsubscribe(listener);
    }
  });
});
