import { describe, expect, it } from 'vitest';
import { measureSessionsPageRead, sessionsPageReadChannel, type SessionsPageReadMeasurement } from './sessions-page-measurement';

describe('sessions page read measurement', () => {
  it('records concurrent stages and failures without publishing private values', async () => {
    const events: SessionsPageReadMeasurement[] = [];
    const listener = (event: unknown) => events.push(event as SessionsPageReadMeasurement);
    sessionsPageReadChannel.subscribe(listener);
    try {
      expect(
        await measureSessionsPageRead(async (stage) => Promise.all([stage('databaseMs', async () => 'private result'), stage('healthMs', async () => 1)]))
      ).toEqual(['private result', 1]);
      await expect(
        measureSessionsPageRead((stage) =>
          stage('databaseMs', async () => {
            throw new Error('private error');
          })
        )
      ).rejects.toThrow('private error');
      expect(events[0]).toEqual({
        operation: 'sessions.page.read',
        durationMs: expect.any(Number),
        databaseMs: expect.any(Number),
        healthMs: expect.any(Number),
        outcome: 'ok',
      });
      expect(events[1]).toMatchObject({ operation: 'sessions.page.read', databaseMs: expect.any(Number), healthMs: null, outcome: 'error' });
      expect(JSON.stringify(events)).not.toContain('private');
    } finally {
      sessionsPageReadChannel.unsubscribe(listener);
    }
  });
});
