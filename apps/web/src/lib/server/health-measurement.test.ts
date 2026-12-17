import { beforeEach, describe, expect, it, vi } from 'vitest';

const { exists, open, close, get } = vi.hoisted(() => ({ exists: vi.fn(), open: vi.fn(), close: vi.fn(), get: vi.fn() }));
vi.mock('node:fs', async (importOriginal) => ({ ...(await importOriginal<typeof import('node:fs')>()), existsSync: exists }));
vi.mock('@acc/db', async (importOriginal) => ({ ...(await importOriginal<typeof import('@acc/db')>()), openDatabase: open, closeDatabase: close }));
vi.mock('./dashboard', () => ({ readDashboard: vi.fn() }));
vi.mock('./catalog', () => ({ accRoot: vi.fn() }));
import { readTelemetryToday } from './health';
import { healthTelemetryReadChannel, type HealthTelemetryReadMeasurement } from './health-measurement';

describe('health telemetry read measurement', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    open.mockReturnValue({ $sqlite: { prepare: () => ({ get }) } });
    get.mockReturnValue({ n: 2 });
  });

  it('counts database work, including absent databases and errors, without exposing data', () => {
    const events: HealthTelemetryReadMeasurement[] = [];
    const listener = (event: unknown) => events.push(event as HealthTelemetryReadMeasurement);
    healthTelemetryReadChannel.subscribe(listener);
    try {
      exists.mockReturnValue(false);
      expect(readTelemetryToday()).toEqual({ sessionsToday: 0, mcpCallsToday: 0 });
      exists.mockReturnValue(true);
      expect(readTelemetryToday()).toEqual({ sessionsToday: 2, mcpCallsToday: 2 });
      get.mockImplementationOnce(() => {
        throw new Error('private error');
      });
      expect(() => readTelemetryToday()).toThrow('private error');
      expect(events).toEqual([
        { operation: 'health.telemetry.read', durationMs: expect.any(Number), connections: 0, queries: 0, outcome: 'ok' },
        { operation: 'health.telemetry.read', durationMs: expect.any(Number), connections: 1, queries: 2, outcome: 'ok' },
        { operation: 'health.telemetry.read', durationMs: expect.any(Number), connections: 1, queries: 1, outcome: 'error' },
      ]);
      expect(close).toHaveBeenCalledTimes(2);
      expect(JSON.stringify(events)).not.toContain('private');
    } finally {
      healthTelemetryReadChannel.unsubscribe(listener);
    }
  });
});
