import { describe, expect, it } from 'vitest';
import { monitorReadChannel, measureMonitorRead, type MonitorReadMeasurement } from './monitor-measurement';

describe('monitor read measurement', () => {
  it('reports duration, counts and outcome without including returned data', async () => {
    const events: MonitorReadMeasurement[] = [];
    const listener = (event: unknown) => events.push(event as MonitorReadMeasurement);
    monitorReadChannel.subscribe(listener);
    try {
      expect(
        await measureMonitorRead(async (count) => {
          count.connections++;
          count.queries += 4;
          return 'private data';
        })
      ).toBe('private data');
      expect(events).toEqual([{ operation: 'monitor.read', durationMs: expect.any(Number), connections: 1, queries: 4, outcome: 'ok' }]);
      expect(events[0].durationMs).toBeGreaterThanOrEqual(0);
      await expect(
        measureMonitorRead(async () => {
          throw new Error('private error');
        })
      ).rejects.toThrow('private error');
      expect(events[1]).toMatchObject({ operation: 'monitor.read', connections: 0, queries: 0, outcome: 'error' });
      expect(JSON.stringify(events)).not.toContain('private');
    } finally {
      monitorReadChannel.unsubscribe(listener);
    }
  });
});
