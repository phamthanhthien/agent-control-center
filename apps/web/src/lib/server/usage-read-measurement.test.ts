import { describe, expect, it, vi } from 'vitest';

const { exists, open, close, insights, summary } = vi.hoisted(() => ({ exists: vi.fn(), open: vi.fn(), close: vi.fn(), insights: vi.fn(), summary: vi.fn() }));
vi.mock('node:fs', async (importOriginal) => ({ ...(await importOriginal<typeof import('node:fs')>()), existsSync: exists }));
vi.mock('@acc/cli', () => ({ ingestNow: vi.fn() }));
vi.mock('@acc/db', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@acc/db')>()),
  openDatabase: open,
  closeDatabase: close,
  readUsageInsights: insights,
  readUsageSummary: summary,
}));
import { readInsightsCsv, readInsightsPage, readSidebarUsage } from './usage';
import { usageReadChannel, type UsageReadMeasurement } from './usage-read-measurement';

describe('usage read measurement', () => {
  it('records each read family, missing databases and failed reads without private details', async () => {
    const events: UsageReadMeasurement[] = [];
    const listener = (event: unknown) => events.push(event as UsageReadMeasurement);
    usageReadChannel.subscribe(listener);
    try {
      exists.mockReturnValue(false);
      await readInsightsPage();
      exists.mockReturnValue(true);
      open.mockReturnValue({});
      insights.mockReturnValue({ totals: { sessions: 1 } });
      await readInsightsCsv({});
      summary.mockImplementation(() => {
        throw new Error('private content');
      });
      await expect(readSidebarUsage()).resolves.toEqual({ agents: [], turns: 0, tokens: null });
      expect(events).toEqual([
        { operation: 'usage.page', durationMs: expect.any(Number), connections: 0, outcome: 'fallback' },
        { operation: 'usage.csv', durationMs: expect.any(Number), connections: 1, outcome: 'ok' },
        { operation: 'usage.sidebar', durationMs: expect.any(Number), connections: 1, outcome: 'fallback' },
      ]);
      expect(close).toHaveBeenCalledTimes(2);
      expect(JSON.stringify(events)).not.toContain('private');
    } finally {
      usageReadChannel.unsubscribe(listener);
    }
  });
});
