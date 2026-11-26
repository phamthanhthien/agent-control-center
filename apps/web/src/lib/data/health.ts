import { doctorReport } from '@acc/cli';
import { accRoot } from '@/lib/catalog';

export type HealthLevel = 'ok' | 'warn' | 'fail';

export interface HealthCheck {
  level: HealthLevel;
  text: string;
}

export interface HealthData {
  checks: HealthCheck[];
  counts: Record<HealthLevel, number>;
  ranAt: string;
}

/** `acc doctor` lines are `ok|warn|fail <text>`. Anything else is kept as a warning so nothing is hidden. */
export function parseDoctorLines(lines: string[]): HealthCheck[] {
  return lines
    .filter((line) => line.trim().length > 0)
    .map((line) => {
      const match = /^(ok|warn|fail)\s+(.*)$/.exec(line);
      return match ? { level: match[1] as HealthLevel, text: match[2] ?? '' } : { level: 'warn' as const, text: line };
    });
}

export function readHealth(now = new Date()): HealthData {
  let lines: string[];
  try {
    lines = doctorReport(accRoot());
  } catch (error) {
    lines = [`fail ${error instanceof Error ? error.message : 'doctor failed'}`];
  }
  const checks = parseDoctorLines(lines);
  const counts = { ok: 0, warn: 0, fail: 0 };
  for (const check of checks) counts[check.level] += 1;
  return { checks, counts, ranAt: now.toISOString() };
}
