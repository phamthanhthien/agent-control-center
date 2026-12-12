import { describe, expect, it, vi } from 'vitest';

const { ingest } = vi.hoisted(() => ({ ingest: vi.fn() }));
vi.mock('@acc/cli', () => ({ ingestNow: ingest }));
import { readInsightsPage } from './usage';
import { usageIngestChannel, type UsageIngestMeasurement } from './usage-ingest-measurement';

describe('usage ingest measurement', () => {
  it('records successful and failed request-triggered ingest without exposing error details', async () => {
    const events: UsageIngestMeasurement[] = [];
    const listener = (event: unknown) => events.push(event as UsageIngestMeasurement);
    usageIngestChannel.subscribe(listener);
    const originalHome = process.env.ACC_HOME;
    process.env.ACC_HOME = 'nonexistent-usage-measurement-home';
    try {
      ingest.mockReset();
      await readInsightsPage();
      ingest.mockImplementationOnce(() => {
        throw new Error('private content');
      });
      await expect(readInsightsPage()).resolves.toMatchObject({ state: 'empty' });
      expect(ingest).toHaveBeenCalledTimes(2);
      expect(events).toEqual([
        { operation: 'usage.ingest', durationMs: expect.any(Number), outcome: 'ok' },
        { operation: 'usage.ingest', durationMs: expect.any(Number), outcome: 'error' },
      ]);
      expect(JSON.stringify(events)).not.toContain('private');
    } finally {
      if (originalHome === undefined) delete process.env.ACC_HOME;
      else process.env.ACC_HOME = originalHome;
      usageIngestChannel.unsubscribe(listener);
    }
  });
});
