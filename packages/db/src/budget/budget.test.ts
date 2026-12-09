import { describe, expect, it } from 'vitest';
import { DEFAULT_THRESHOLDS } from '@acc/core';
import { closeDatabase, logMcpCall, openDatabase } from '../index.js';
import {
  NEVER_USED_DAYS,
  firstSyncAt,
  lastUsedArtifacts,
  listBudgetSnapshots,
  neverUsedIds,
  readBudgetCache,
  readBudgetThresholds,
  readLoadOverrides,
  saveBudgetSnapshot,
  setBudgetThreshold,
  setLoadOverride,
  writeBudgetCache,
} from './store.js';

const DAY = 86_400_000;
const NOW = Date.parse('2026-12-08T12:00:00Z');

function seedWorkspace(db: ReturnType<typeof openDatabase>, id: string, firstSync: string): void {
  db.$sqlite
    .prepare("INSERT INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES (?, ?, NULL, 'local', 'hybrid', ?)")
    .run(id, `/tmp/${id}`, firstSync);
  db.$sqlite
    .prepare(
      "INSERT INTO sync_runs (id, workspace_id, machine_id, rules_version, content_mode, result, started_at, finished_at) VALUES (?, ?, 'm', '1', 'hybrid', 'ok', ?, ?)"
    )
    .run(`run-${id}-1`, id, firstSync, firstSync);
  db.$sqlite
    .prepare(
      "INSERT INTO sync_runs (id, workspace_id, machine_id, rules_version, content_mode, result, started_at, finished_at) VALUES (?, ?, 'm', '1', 'hybrid', 'ok', ?, ?)"
    )
    .run(`run-${id}-2`, id, new Date(NOW).toISOString(), new Date(NOW).toISOString());
}

describe('load overrides', () => {
  it('stores one on-demand choice per artifact and workspace, and inherit removes it', () => {
    const db = openDatabase(':memory:');
    setLoadOverride(db, 'alpha', 'rule', 'docs', 'on-demand', new Date(NOW));
    setLoadOverride(db, 'alpha', 'skill', 'report', 'on-demand', new Date(NOW));
    setLoadOverride(db, 'beta', 'rule', 'docs', 'on-demand', new Date(NOW));
    expect(readLoadOverrides(db, 'alpha')).toEqual([
      { kind: 'rule', artifactId: 'docs' },
      { kind: 'skill', artifactId: 'report' },
    ]);
    expect(setLoadOverride(db, 'alpha', 'rule', 'docs', 'on-demand', new Date(NOW))).toBe(false);
    expect(setLoadOverride(db, 'alpha', 'rule', 'docs', 'inherit', new Date(NOW))).toBe(true);
    expect(readLoadOverrides(db, 'alpha')).toEqual([{ kind: 'skill', artifactId: 'report' }]);
    expect(readLoadOverrides(db, 'beta')).toHaveLength(1);
    closeDatabase(db);
  });
});

describe('thresholds', () => {
  it('returns the defaults, then the stored values, ignoring a stored value that is not a number', () => {
    const db = openDatabase(':memory:');
    expect(readBudgetThresholds(db)).toEqual(DEFAULT_THRESHOLDS);
    setBudgetThreshold(db, 'rules', 7000);
    setBudgetThreshold(db, 'bundleSkills', 0);
    db.$sqlite.prepare("INSERT OR REPLACE INTO context_budget_settings (key, value, updated_at) VALUES ('skills', 'abc', 'x')").run();
    expect(readBudgetThresholds(db)).toEqual({ ...DEFAULT_THRESHOLDS, rules: 7000, bundleSkills: 0 });
    expect(() => setBudgetThreshold(db, 'total', -1)).toThrow();
    expect(() => setBudgetThreshold(db, 'nope' as 'total', 1)).toThrow();
    closeDatabase(db);
  });
});

describe('snapshots', () => {
  it('keeps one row per day, agent and part, newest value wins, and lists by workspace', () => {
    const db = openDatabase(':memory:');
    const parts = { rules: 100, skills: 20, mcp: 300, memory: 0, handoff: 0 };
    saveBudgetSnapshot(db, 'alpha', 'cursor', parts, new Date('2026-12-07T08:00:00Z'));
    saveBudgetSnapshot(db, 'alpha', 'cursor', { ...parts, rules: 150 }, new Date('2026-12-07T20:00:00Z'));
    saveBudgetSnapshot(db, 'alpha', 'cursor', parts, new Date('2026-12-08T08:00:00Z'));
    saveBudgetSnapshot(db, 'beta', 'kiro', parts, new Date('2026-12-08T08:00:00Z'));
    const rows = listBudgetSnapshots(db, 'alpha', { agentId: 'cursor' });
    expect(rows.filter((row) => row.part === 'rules').map((row) => [row.day, row.tokens])).toEqual([
      ['2026-12-07', 150],
      ['2026-12-08', 100],
    ]);
    expect(rows.some((row) => row.workspaceId === 'beta')).toBe(false);
    closeDatabase(db);
  });
});

describe('cache', () => {
  it('returns the payload only for the fingerprint it was stored with', () => {
    const db = openDatabase(':memory:');
    expect(readBudgetCache(db, 'alpha', 'f1')).toBeNull();
    writeBudgetCache(db, 'alpha', 'f1', { total: 5 }, new Date(NOW));
    expect(readBudgetCache(db, 'alpha', 'f1')).toEqual({ payload: { total: 5 }, computedAt: new Date(NOW).toISOString() });
    expect(readBudgetCache(db, 'alpha', 'f2')).toBeNull();
    writeBudgetCache(db, 'alpha', 'f2', { total: 6 }, new Date(NOW));
    expect(readBudgetCache(db, 'alpha', 'f1')).toBeNull();
    closeDatabase(db);
  });
});

describe('use of rules and skills', () => {
  it('reads the last use per artifact from mcp_calls of one workspace', () => {
    const db = openDatabase(':memory:');
    seedWorkspace(db, 'alpha', new Date(NOW - 30 * DAY).toISOString());
    logMcpCall(db, { tool: 'get_rules', artifactIds: ['docs', 'style'], workspaceId: 'alpha', ts: NOW - 20 * DAY });
    logMcpCall(db, { tool: 'get_rules', artifactIds: ['docs'], workspaceId: 'alpha', ts: NOW - 2 * DAY });
    logMcpCall(db, { tool: 'get_skill', artifactIds: ['report'], workspaceId: 'alpha', ts: NOW - 5 * DAY });
    logMcpCall(db, { tool: 'get_rules', artifactIds: ['other-ws'], workspaceId: 'beta', ts: NOW - 1 * DAY });
    logMcpCall(db, { tool: 'search', workspaceId: 'alpha', ts: NOW - 1 * DAY });
    const used = lastUsedArtifacts(db, 'alpha');
    expect(used.get('rule:docs')).toEqual({ at: new Date(NOW - 2 * DAY).toISOString(), count: 2 });
    expect(used.get('rule:style')?.count).toBe(1);
    expect(used.get('skill:report')?.count).toBe(1);
    expect(used.has('rule:other-ws')).toBe(false);
    closeDatabase(db);
  });

  it('flags items loaded for 14+ days with no recorded use, and nothing for a young workspace', () => {
    const db = openDatabase(':memory:');
    seedWorkspace(db, 'alpha', new Date(NOW - 30 * DAY).toISOString());
    seedWorkspace(db, 'young', new Date(NOW - 3 * DAY).toISOString());
    logMcpCall(db, { tool: 'get_skill', artifactIds: ['report'], workspaceId: 'alpha', ts: NOW - 5 * DAY });
    const items = [
      { kind: 'rule' as const, id: 'docs' },
      { kind: 'skill' as const, id: 'report' },
      { kind: 'skill' as const, id: 'idle' },
    ];
    expect(NEVER_USED_DAYS).toBe(14);
    expect(firstSyncAt(db, 'alpha')).toBe(new Date(NOW - 30 * DAY).toISOString());
    expect([...neverUsedIds(db, 'alpha', items, NOW)].sort()).toEqual(['rule:docs', 'skill:idle']);
    expect([...neverUsedIds(db, 'young', items, NOW)]).toEqual([]);
    expect(firstSyncAt(db, 'missing')).toBeNull();
    closeDatabase(db);
  });
});
