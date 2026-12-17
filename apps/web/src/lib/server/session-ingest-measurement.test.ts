import { describe, expect, it } from 'vitest';
import { measureSessionIngest, sessionIngestChannel, type SessionIngestMeasurement } from './session-ingest-measurement';

describe('session ingest measurement', () => {
  it('reports every attempt and preserves results and errors without exposing data', () => {
    const events: SessionIngestMeasurement[] = [];
    const listener = (event: unknown) => events.push(event as SessionIngestMeasurement);
    sessionIngestChannel.subscribe(listener);
    try {
      expect(measureSessionIngest(() => 'private result')).toBe('private result');
      expect(() =>
        measureSessionIngest(() => {
          throw new Error('private error');
        })
      ).toThrow('private error');
      expect(events).toEqual([
        { operation: 'sessions.ingest', durationMs: expect.any(Number), outcome: 'ok' },
        { operation: 'sessions.ingest', durationMs: expect.any(Number), outcome: 'error' },
      ]);
      expect(events.every((event) => event.durationMs >= 0)).toBe(true);
      expect(JSON.stringify(events)).not.toContain('private');
    } finally {
      sessionIngestChannel.unsubscribe(listener);
    }
  });
});
