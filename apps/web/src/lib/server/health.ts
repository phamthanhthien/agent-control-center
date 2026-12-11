import 'server-only';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { doctorReport } from '@acc/cli';
import { closeDatabase, openDatabase } from '@acc/db';
import { accRoot } from './catalog';
import { readDashboard } from './dashboard';
import { readViaServer } from './read-mode';
import { measureHealthTelemetryRead } from './health-measurement';

export type HealthLevel = 'ok' | 'warn' | 'fail';

export interface HealthCheck {
  level: HealthLevel;
  text: string;
}

export interface HealthFacts {
  workspaces: number;
  sessionsToday: number;
  mcpCallsToday: number;
  openDrift: number;
}

export interface HealthData {
  checks: HealthCheck[];
  counts: Record<HealthLevel, number>;
  ranAt: string;
  facts: HealthFacts;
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

/** Sessions and MCP calls since local midnight, straight from the telemetry tables. Zero when there is no database. */
export function readTelemetryToday(now = new Date()): { sessionsToday: number; mcpCallsToday: number } {
  return measureHealthTelemetryRead((count) => {
    const file = path.join(process.env.ACC_HOME ?? path.join(homedir(), '.acc'), 'acc.db');
    if (!existsSync(file)) return { sessionsToday: 0, mcpCallsToday: 0 };
    const since = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
    const db = openDatabase(file);
    count.connections++;
    try {
      const one = (sql: string) => {
        count.queries++;
        return Number((db.$sqlite.prepare(sql).get(since) as { n: number }).n);
      };
      return {
        sessionsToday: one('SELECT count(*) AS n FROM agent_sessions WHERE started_at >= ?'),
        mcpCallsToday: one('SELECT count(*) AS n FROM mcp_calls WHERE ts >= ?'),
      };
    } finally {
      closeDatabase(db);
    }
  });
}

export async function readHealthFacts(now = new Date()): Promise<HealthFacts> {
  const dash = await readDashboard();
  return {
    workspaces: dash.repos.length,
    openDrift: dash.events.filter((event) => !event.resolvedAt && event.detectedBy !== 'restored').length,
    ...readTelemetryToday(now),
  };
}

export async function readHealth(now = new Date()): Promise<HealthData> {
  const served = await readViaServer<HealthData>((client) => client.api.v1.health.report.$get());
  if (served) return served;
  let lines: string[];
  try {
    lines = doctorReport(accRoot());
  } catch (error) {
    lines = [`fail ${error instanceof Error ? error.message : 'doctor failed'}`];
  }
  const checks = parseDoctorLines(lines);
  const counts = { ok: 0, warn: 0, fail: 0 };
  for (const check of checks) counts[check.level] += 1;
  return { checks, counts, ranAt: now.toISOString(), facts: await readHealthFacts(now) };
}
