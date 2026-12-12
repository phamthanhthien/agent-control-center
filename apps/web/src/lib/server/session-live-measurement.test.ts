import { describe, expect, it } from 'vitest';
import { measureSessionLiveRead, sessionLiveChannel, type SessionLiveMeasurement } from './session-live-measurement';

describe('session live read measurement', () => {
  it('preserves results and errors while publishing only operation, timing and outcome', async () => {
    const events: SessionLiveMeasurement[] = [];
    const listener = (event: unknown) => events.push(event as SessionLiveMeasurement);
    sessionLiveChannel.subscribe(listener);
    try {
      expect(await measureSessionLiveRead('session.rows', async () => 'private content')).toBe('private content');
      await expect(
        measureSessionLiveRead('session.mark', async () => {
          throw new Error('private error');
        })
      ).rejects.toThrow('private error');
      expect(events).toEqual([
        { operation: 'session.rows', durationMs: expect.any(Number), outcome: 'ok' },
        { operation: 'session.mark', durationMs: expect.any(Number), outcome: 'error' },
      ]);
      expect(events.every((event) => event.durationMs >= 0)).toBe(true);
      expect(JSON.stringify(events)).not.toContain('private');
    } finally {
      sessionLiveChannel.unsubscribe(listener);
    }
  });
});
