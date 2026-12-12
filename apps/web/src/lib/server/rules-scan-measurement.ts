import 'server-only';
import { channel } from 'node:diagnostics_channel';
import { performance } from 'node:perf_hooks';

export interface RulesScanMeasurement {
  operation: 'rules.scan';
  durationMs: number;
  directories: number;
  filesRead: number;
  outcome: 'ok' | 'error';
}

/** Opt-in process-local measurements, without paths or file contents. */
export const rulesScanChannel = channel('acc.rules.scan');

export function measureRulesScan<T>(scan: (count: { directories: number; filesRead: number }) => T): T {
  const count = { directories: 0, filesRead: 0 };
  if (!rulesScanChannel.hasSubscribers) return scan(count);
  const start = performance.now();
  let outcome: RulesScanMeasurement['outcome'] = 'error';
  try {
    const result = scan(count);
    outcome = 'ok';
    return result;
  } finally {
    rulesScanChannel.publish({ operation: 'rules.scan', durationMs: performance.now() - start, ...count, outcome } satisfies RulesScanMeasurement);
  }
}
