import { describe, expect, it } from 'vitest';
import { dashboardReadChannel, measureDashboardRead, type DashboardReadMeasurement } from './dashboard-measurement';

describe('dashboard read measurement', () => {
  it('reports duration, counts and outcome without including returned data', async () => {
    const events: DashboardReadMeasurement[] = [];
    const listener = (event: unknown) => events.push(event as DashboardReadMeasurement);
    dashboardReadChannel.subscribe(listener);
    try {
      expect(
        await measureDashboardRead(async (count) => {
          count.connections++;
          count.queries += 4;
          return 'private data';
        })
      ).toBe('private data');
      expect(events).toEqual([{ operation: 'dashboard.read', durationMs: expect.any(Number), connections: 1, queries: 4, outcome: 'ok' }]);
      expect(events[0].durationMs).toBeGreaterThanOrEqual(0);
      await expect(
        measureDashboardRead(async () => {
          throw new Error('private error');
        })
      ).rejects.toThrow('private error');
      expect(events[1]).toMatchObject({ operation: 'dashboard.read', connections: 0, queries: 0, outcome: 'error' });
      expect(JSON.stringify(events)).not.toContain('private');
    } finally {
      dashboardReadChannel.unsubscribe(listener);
    }
  });
});
