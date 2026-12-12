import 'server-only';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { budgetReport, type BudgetReport } from '@acc/cli';
import { closeDatabase, openDatabase, readBudgetThresholds, readBudgetTrend } from '@acc/db';
import { DEFAULT_THRESHOLDS, type BudgetThresholds } from '@acc/core';
import { readViaServer } from '@/lib/server/read-mode';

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

/** The budget of one workspace (cached until something changes) and its 30-day trend from the daily snapshots. */
export async function readRepoBudget(workspaceId: string): Promise<RepoBudgetData> {
  let report: BudgetReport | null = null;
  let error: string | null = null;
  try {
    report = await budgetReport(workspaceId);
  } catch (caught) {
    error = caught instanceof Error ? caught.message : 'Could not compute the budget';
  }
  const served = await readViaServer<{ trend: Record<string, TrendPoint[]> }>((client) =>
    client.api.v1.budget.trend[':id'].$get({ param: { id: workspaceId } })
  );
  let trend: Record<string, TrendPoint[]> = served?.trend ?? {};
  const file = dbFile();
  if (!served && existsSync(file)) {
    const db = openDatabase(file);
    try {
      trend = readBudgetTrend(db, workspaceId);
    } finally {
      closeDatabase(db);
    }
  }
  return { workspaceId, report, error, trend };
}

export async function readThresholds(): Promise<BudgetThresholds> {
  const served = await readViaServer<BudgetThresholds>((client) => client.api.v1.budget.thresholds.$get());
  if (served) return served;
  const file = dbFile();
  if (!existsSync(file)) return { ...DEFAULT_THRESHOLDS };
  const db = openDatabase(file);
  try {
    return readBudgetThresholds(db);
  } finally {
    closeDatabase(db);
  }
}
