import { describe, expect, it } from 'vitest';
import { measureSessionDetail, sessionDetailChannel, type SessionDetailMeasurement } from './session-detail-measurement';

describe('session detail measurement', () => {
  it('reports timing and errors without exposing session data', async () => {
    const events: SessionDetailMeasurement[] = [];
    const listener = (event: unknown) => events.push(event as SessionDetailMeasurement);
    sessionDetailChannel.subscribe(listener);
    try {
      expect(await measureSessionDetail(async () => 'private content')).toBe('private content');
      await expect(
        measureSessionDetail(async () => {
          throw new Error('private error');
        })
      ).rejects.toThrow('private error');
      expect(events).toEqual([
        { operation: 'session.detail', durationMs: expect.any(Number), outcome: 'ok' },
        { operation: 'session.detail', durationMs: expect.any(Number), outcome: 'error' },
      ]);
      expect(events.every((event) => event.durationMs >= 0)).toBe(true);
      expect(JSON.stringify(events)).not.toContain('private');
    } finally {
      sessionDetailChannel.unsubscribe(listener);
    }
  });
});
