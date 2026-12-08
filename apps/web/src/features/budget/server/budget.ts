import 'server-only';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { budgetReport, type BudgetReport } from '@acc/cli';
import { closeDatabase, listBudgetSnapshots, openDatabase, readBudgetThresholds } from '@acc/db';
import { DEFAULT_THRESHOLDS, type BudgetThresholds } from '@acc/core';

export type { BudgetReport } from '@acc/cli';

export interface TrendPoint {
  day: string;
  total: number;
}

export interface RepoBudgetData {
  workspaceId: string;
  report: BudgetReport | null;
  error: string | null;
  /** Per agent, one point per day with a snapshot, oldest first. */
  trend: Record<string, TrendPoint[]>;
}

function dbFile(): string {
  return path.join(process.env.ACC_HOME ?? path.join(homedir(), '.acc'), 'acc.db');
}

const DAY = 86_400_000;

/** The budget of one workspace (cached until something changes) and its 30-day trend from the daily snapshots. */
export async function readRepoBudget(workspaceId: string): Promise<RepoBudgetData> {
  let report: BudgetReport | null = null;
  let error: string | null = null;
  try {
    report = await budgetReport(workspaceId);
  } catch (caught) {
    error = caught instanceof Error ? caught.message : 'Could not compute the budget';
  }
  const trend: Record<string, TrendPoint[]> = {};
  const file = dbFile();
  if (existsSync(file)) {
    const db = openDatabase(file);
    try {
      const rows = listBudgetSnapshots(db, workspaceId, { sinceDay: new Date(Date.now() - 30 * DAY).toISOString().slice(0, 10) });
      const byAgentDay = new Map<string, Map<string, number>>();
      for (const row of rows) {
        const days = byAgentDay.get(row.agentId) ?? new Map<string, number>();
        days.set(row.day, (days.get(row.day) ?? 0) + row.tokens);
        byAgentDay.set(row.agentId, days);
      }
      for (const [agent, days] of byAgentDay) trend[agent] = [...days].sort((a, b) => a[0].localeCompare(b[0])).map(([day, total]) => ({ day, total }));
    } finally {
      closeDatabase(db);
    }
  }
  return { workspaceId, report, error, trend };
}

export function readThresholds(): BudgetThresholds {
  const file = dbFile();
  if (!existsSync(file)) return { ...DEFAULT_THRESHOLDS };
  const db = openDatabase(file);
  try {
    return readBudgetThresholds(db);
  } finally {
    closeDatabase(db);
  }
}
