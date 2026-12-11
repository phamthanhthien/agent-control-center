import type { HealthIdentity } from './container.js';

export type ExpectedServerIdentity = Pick<HealthIdentity, 'apiVersion' | 'schemaVersion' | 'appVersion' | 'homeId'>;

/** Reject a server from another home or an incompatible installation before using it. */
export function assertCompatibleServer(actual: HealthIdentity, expected: ExpectedServerIdentity): void {
  for (const field of ['apiVersion', 'schemaVersion', 'appVersion', 'homeId'] as const) {
    if (!actual[field] || actual[field] !== expected[field]) {
      throw new Error(`Local server ${field} mismatch; restart the server for the correct ACC home and version`);
    }
  }
  if (!actual.instanceId) throw new Error('Local server instanceId is missing; restart the server');
}
