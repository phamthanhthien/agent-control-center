import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeDatabase, openDatabase, saveBudgetSnapshot, setBudgetThreshold } from '@acc/db';
import { createContainer } from '@acc/server/container';
import { stopServer, waitForServer } from '@acc/server/control';
import { runServer } from '@acc/server/lifecycle';
import { createReadServices } from '@acc/server/reads';
import { readRepoBudget, readThresholds } from './budget';
import { readInsightsCsv, readInsightsPage } from '@/lib/server/usage';

vi.mock('@acc/cli', () => ({
  ingestNow: () => undefined,
  budgetReport: async () => {
    throw new Error('no report in this test');
  },
}));

const saved = { home: process.env.ACC_HOME, mode: process.env.ACC_READ_MODE };
let home: string;

beforeEach(() => {
  home = realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-insights-read-')));
  process.env.ACC_HOME = home;
  delete process.env.ACC_READ_MODE;
});

afterEach(() => {
  rmSync(home, { recursive: true, force: true });
  for (const [key, value] of [
    ['ACC_HOME', saved.home],
    ['ACC_READ_MODE', saved.mode],
  ] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

const zero = { rules: 0, skills: 0, mcp: 0, memory: 0, handoff: 0 };

describe('insights and budget reads', () => {
  it('come from a running server the same as from the database in this process (parity)', async () => {
    const now = new Date();
    const noon = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12).toISOString();
    const db = openDatabase(path.join(home, 'acc.db'));
    try {
      db.$sqlite
        .prepare(
          "INSERT INTO agent_sessions (id, target_id, native_id, workspace_id, machine_id, started_at, last_event_at, status, turns, tool_calls) VALUES ('s1', 'kiro', 's1', 'app', 'm1', ?, ?, 'ended', 3, 1)"
        )
        .run(noon, noon);
      setBudgetThreshold(db, 'rules', 7000);
      saveBudgetSnapshot(db, 'app', 'kiro', { ...zero, rules: 100 }, now);
    } finally {
      closeDatabase(db);
    }
    const direct = {
      page: await readInsightsPage({ range: '7' }),
      csv: await readInsightsCsv({ range: '7' }),
      thresholds: await readThresholds(),
      budget: await readRepoBudget('app'),
    };
    expect(direct.page.state).toBe('data');
    expect(direct.thresholds.rules).toBe(7000);
    expect(Object.keys(direct.budget.trend)).toEqual(['kiro']);
    const container = createContainer({ home, schemaVersion: 'test', appVersion: 'test' });
    const reads = createReadServices({ home, root: home, doctor: () => [], acp: () => false });
    const stopped = runServer(container, { home, appVersion: 'test', reads });
    try {
      await waitForServer(home);
      process.env.ACC_READ_MODE = 'server';
      expect(await readInsightsPage({ range: '7' })).toEqual(direct.page);
      expect(await readInsightsCsv({ range: '7' })).toEqual(direct.csv);
      expect(await readThresholds()).toEqual(direct.thresholds);
      expect(await readRepoBudget('app')).toEqual(direct.budget);
    } finally {
      await stopServer(home);
      await stopped;
    }
  });

  it('answer defaults and empty tables in direct mode when there is no database', async () => {
    expect((await readThresholds()).rules).toBeGreaterThan(0);
    expect((await readInsightsPage({})).state).toBe('empty');
    expect((await readRepoBudget('app')).trend).toEqual({});
  });
});
