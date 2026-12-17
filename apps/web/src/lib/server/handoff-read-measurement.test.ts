import { describe, expect, it, vi } from 'vitest';

vi.mock('@acc/cli', () => ({ ingestNow: vi.fn() }));
import { readHandoffSwitches, readRepoHandoff, readSessionHandoff, readThreads } from './handoff';
import { handoffReadChannel, measureHandoffRead, type HandoffReadMeasurement } from './handoff-read-measurement';

describe('handoff read measurement', () => {
  it('records each missing database fallback without exposing identifiers', () => {
    const events: HandoffReadMeasurement[] = [];
    const listener = (event: unknown) => events.push(event as HandoffReadMeasurement);
    const originalHome = process.env.ACC_HOME;
    process.env.ACC_HOME = 'nonexistent-handoff-read-measurement-home';
    handoffReadChannel.subscribe(listener);
    try {
      readSessionHandoff('private-session', 'private-workspace');
      readRepoHandoff('private-workspace');
      readThreads();
      readHandoffSwitches();
      expect(events).toEqual(
        ['handoff.session', 'handoff.repo', 'handoff.threads', 'handoff.switches'].map((operation) => ({
          operation,
          durationMs: expect.any(Number),
          connections: 0,
          outcome: 'fallback',
        }))
      );
      expect(JSON.stringify(events)).not.toContain('private');
    } finally {
      if (originalHome === undefined) delete process.env.ACC_HOME;
      else process.env.ACC_HOME = originalHome;
      handoffReadChannel.unsubscribe(listener);
    }
  });

  it('records connection attempts and errors while preserving thrown errors', () => {
    const events: HandoffReadMeasurement[] = [];
    const listener = (event: unknown) => events.push(event as HandoffReadMeasurement);
    handoffReadChannel.subscribe(listener);
    try {
      expect(() =>
        measureHandoffRead('handoff.repo', (state) => {
          state.connections++;
          throw new Error('private-error');
        })
      ).toThrow('private-error');
      expect(events).toEqual([{ operation: 'handoff.repo', durationMs: expect.any(Number), connections: 1, outcome: 'error' }]);
    } finally {
      handoffReadChannel.unsubscribe(listener);
    }
  });
});
