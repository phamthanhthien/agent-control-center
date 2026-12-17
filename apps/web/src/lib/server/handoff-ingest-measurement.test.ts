import { describe, expect, it, vi } from 'vitest';

const { ingest } = vi.hoisted(() => ({ ingest: vi.fn() }));
vi.mock('@acc/cli', () => ({ ingestNow: ingest }));
import { readRepoHandoff, readSessionHandoff, readThreads, readHandoffSwitches } from './handoff';
import { handoffIngestChannel, type HandoffIngestMeasurement } from './handoff-ingest-measurement';

describe('handoff ingest measurement', () => {
  it('records each request-triggered ingest and preserves fallback on failure without leaking identifiers', () => {
    const events: HandoffIngestMeasurement[] = [];
    const listener = (event: unknown) => events.push(event as HandoffIngestMeasurement);
    const originalHome = process.env.ACC_HOME;
    process.env.ACC_HOME = 'nonexistent-handoff-measurement-home';
    handoffIngestChannel.subscribe(listener);
    try {
      ingest.mockReset();
      readSessionHandoff('private-session', 'private-workspace');
      ingest.mockImplementationOnce(() => {
        throw new Error('private-error');
      });
      expect(readRepoHandoff('private-workspace').state).toBe('none');
      readThreads();
      readHandoffSwitches();
      expect(ingest).toHaveBeenCalledTimes(3);
      expect(events).toEqual([
        { operation: 'handoff.session', durationMs: expect.any(Number), outcome: 'ok' },
        { operation: 'handoff.repo', durationMs: expect.any(Number), outcome: 'error' },
        { operation: 'handoff.threads', durationMs: expect.any(Number), outcome: 'ok' },
      ]);
      expect(JSON.stringify(events)).not.toContain('private');
    } finally {
      if (originalHome === undefined) delete process.env.ACC_HOME;
      else process.env.ACC_HOME = originalHome;
      handoffIngestChannel.unsubscribe(listener);
    }
  });
});
