import 'server-only';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { budgetReport, type BudgetReport } from '@acc/cli';
import { closeDatabase, openDatabase, readBudgetCacheAny } from '@acc/db';

/* The small context-budget total of the Overview. It only reads the cache, so the page stays fast; workspaces with no
 * fresh result are computed one by one in the background of the dashboard process and show up on the next refresh. */

export interface BudgetTotal {
  /** The adapter with the largest total. */
  agentId: string;
  total: number;
  level: 'ok' | 'warn' | 'over';
  computedAt: string;
}

const PRIME_EVERY_MS = 10 * 60_000;
const primedAt = new Map<string, number>();
let running: Promise<void> | null = null;

function totalOf(report: BudgetReport, computedAt: string): BudgetTotal | null {
  const top = [...report.agents].sort((a, b) => b.total - a.total)[0];
  return top ? { agentId: top.agentId, total: top.total, level: top.levels.total, computedAt } : null;
}

async function prime(ids: string[]): Promise<void> {
  for (const id of ids) {
    primedAt.set(id, Date.now());
    try {
      await budgetReport(id);
    } catch {
      // A workspace that cannot be measured (path gone, disabled) just has no total.
    }
  }
}

export function readBudgetTotals(ids: string[]): Record<string, BudgetTotal> {
  const file = path.join(process.env.ACC_HOME ?? path.join(homedir(), '.acc'), 'acc.db');
  const out: Record<string, BudgetTotal> = {};
  if (!existsSync(file)) return out;
  const db = openDatabase(file);
  try {
    for (const id of ids) {
      const hit = readBudgetCacheAny<BudgetReport>(db, id);
      const total = hit ? totalOf(hit.payload, hit.computedAt) : null;
      if (total) out[id] = total;
    }
  } finally {
    closeDatabase(db);
  }
  const stale = ids.filter((id) => Date.now() - (primedAt.get(id) ?? 0) > PRIME_EVERY_MS);
  if (stale.length > 0 && !running) {
    running = prime(stale).finally(() => {
      running = null;
    });
  }
  return out;
}
