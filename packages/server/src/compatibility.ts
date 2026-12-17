import type { HealthIdentity } from './container.js';

export type ExpectedServerIdentity = Pick<HealthIdentity, 'apiVersion' | 'schemaVersion' | 'appVersion' | 'homeId'>;

/** Reject malformed health responses, another home, or an incompatible installation before using it. */
export function assertCompatibleServer(actual: unknown, expected: ExpectedServerIdentity): asserts actual is HealthIdentity {
  if (typeof actual !== 'object' || actual === null || Array.isArray(actual)) {
    throw new Error('Invalid local server health identity; restart the server');
  }
  const identity = actual as Record<string, unknown>;
  for (const field of ['apiVersion', 'schemaVersion', 'appVersion', 'homeId'] as const) {
    if (typeof identity[field] !== 'string' || !identity[field] || identity[field] !== expected[field]) {
      throw new Error(`Local server ${field} mismatch; restart the server for the correct ACC home and version`);
    }
  }
  if (typeof identity.instanceId !== 'string' || !identity.instanceId) {
    throw new Error('Local server instanceId is missing; restart the server');
  }
}
