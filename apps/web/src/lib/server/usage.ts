import 'server-only';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { ingestNow } from '@acc/cli';
import {
  closeDatabase,
  emptyUsageInsights,
  openDatabase,
  readUsageInsights,
  readUsageSummary,
  type UsageGroup,
  type UsageInsights,
  type UsageRange,
  type UsageTotals,
} from '@acc/db';
import { resolveUsageRange, type UsageRangeChoice, type UsageRangeParams } from '@/lib/usage-range';
import { readViaServer } from './read-mode';
import { refreshForRead } from './request-ingest';
import { measureUsageIngest } from './usage-ingest-measurement';
import { measureUsageRead, type UsageReadMeasurement } from './usage-read-measurement';

/* Read helpers for the Insights page, its CSV export and the sidebar widget. Server only. */

const home = () => process.env.ACC_HOME ?? path.join(homedir(), '.acc');
const dbFile = () => path.join(home(), 'acc.db');

async function withDb<T>(operation: UsageReadMeasurement['operation'], fn: (db: ReturnType<typeof openDatabase>) => T, fallback: T): Promise<T> {
  return measureUsageRead(operation, (state) => {
    if (!existsSync(dbFile())) {
      state.fallback = true;
      return fallback;
    }
    state.connections++;
    const db = openDatabase(dbFile());
    try {
      return fn(db);
    } catch {
      state.fallback = true;
      return fallback;
    } finally {
      closeDatabase(db);
    }
  });
}

function safeIngest(): void {
  refreshForRead(() => measureUsageIngest(() => ingestNow({ autoPrune: false })));
}

/** Only the days of a range choice: the tables carry the range they cover, without the preset. */
const daysOf = (range: UsageRange): UsageRange => ({ from: range.from, to: range.to });

/** The Insights tables from the local server in server mode; null in direct mode and when the server does not answer. */
function insightsViaServer(range: UsageRange): Promise<UsageInsights | null> {
  return readViaServer<UsageInsights>((client) => client.api.v1.insights.$get({ query: { from: range.from, to: range.to } }));
}

export interface InsightsPageData {
  range: UsageRangeChoice;
  /** `empty`: no database or no session in range. */
  state: 'data' | 'empty';
  insights: UsageInsights | null;
}

export async function readInsightsPage(params: UsageRangeParams = {}): Promise<InsightsPageData> {
  const range = resolveUsageRange(params);
  safeIngest();
  const insights = (await insightsViaServer(range)) ?? (await withDb('usage.page', (db) => readUsageInsights(db, daysOf(range)), null));
  return { range, state: insights && insights.totals.sessions > 0 ? 'data' : 'empty', insights };
}

/** The tables of the CSV export for one range; all zero when there is no database. */
export async function readInsightsCsv(params: UsageRangeParams): Promise<UsageInsights> {
  const range = resolveUsageRange(params);
  return (await insightsViaServer(range)) ?? (await withDb('usage.csv', (db) => readUsageInsights(db, daysOf(range)), emptyUsageInsights(daysOf(range))));
}

export interface SidebarUsage {
  /**
   * Today's usage of each adapter that had a session today. `tokens` null means the adapter did not report any. The other
   * fields come from what ACC records itself, so they exist for every adapter: `failureRate` is null with no tool calls,
   * `peakContextPct` is null when the agent never reported its context fill.
   */
  agents: {
    id: string;
    sessions: number;
    turns: number;
    tokens: number | null;
    toolCalls: number;
    failureRate: number | null;
    peakContextPct: number | null;
  }[];
  turns: number;
  /** Null when no adapter reported tokens today. */
  tokens: number | null;
}

const NONE: SidebarUsage = { agents: [], turns: 0, tokens: null };

const pick = (row: UsageGroup | UsageTotals) => ({
  sessions: row.sessions,
  turns: row.turns,
  tokens: row.tokens,
  toolCalls: row.toolCalls,
  failureRate: row.failureRate,
  peakContextPct: row.peakContextPct,
});

/** Today's turns and tokens per adapter, for the sidebar. Never throws: the sidebar must not break a page. */
export async function readSidebarUsage(): Promise<SidebarUsage> {
  return withDb(
    'usage.sidebar',
    (db) => {
      const now = new Date();
      const pad = (n: number) => String(n).padStart(2, '0');
      const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
      const range: UsageRange = { from: today, to: today };
      const summary = readUsageSummary(db, range);
      return {
        agents: summary.byAgent.map((row) => ({ id: row.key, ...pick(row) })),
        turns: summary.totals.turns,
        tokens: summary.totals.tokens,
      };
    },
    NONE
  );
}
