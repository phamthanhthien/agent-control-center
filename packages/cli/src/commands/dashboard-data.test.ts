import { describe, expect, it } from 'vitest';
import type { SessionRow, WorkspacesCore } from '@acc/db';
import { enabledAgents, shapeHookHealth, shapeOverview, type OverviewInput } from './dashboard-data.js';
import type { ResolveTable, SwitchData } from './switch-data.js';

function session(id: string, patch: Partial<SessionRow> = {}): SessionRow {
  return {
    id,
    subagent: null,
    tokens: null,
    tool: 'kiro',
    repo: 'a',
    inferred: false,
    imported: false,
    originPath: null,
    surface: 'cli',
    startedAt: '2026-12-10T10:00:00.000Z',
    endedAt: null,
    lastEventAt: '2026-12-10T10:00:00.000Z',
    durationMs: 0,
    d: 0,
    startD: 0,
    title: null,
    status: 'ended',
    mode: null,
    model: null,
    turns: 1,
    calls: 2,
    fail: 0,
    files: 0,
    rules: 'mcp',
    locked: 0,
    feature: null,
    ...patch,
  };
}

const state = (on: boolean) => ({ on, decidedBy: 'default' }) as ResolveTable['on']['on'];
/** Rule on by default; a workspace choice of `off` turns it off. */
const table = {
  on: { on: state(true), off: state(false), inherit: state(true) },
  off: { on: state(true), off: state(false), inherit: state(false) },
  inherit: { on: state(true), off: state(false), inherit: state(true) },
} as ResolveTable;

const core: WorkspacesCore = {
  ids: ['a', 'b', 'gone'],
  workspaces: [
    {
      id: 'a',
      path: '/a',
      delivery: 'local',
      contentMode: 'hybrid',
      disabled: false,
      projectOnly: false,
      files: 3,
      managed: 3,
      drift: 1,
      skipped: 0,
      adapters: [],
    },
    {
      id: 'b',
      path: '/b',
      delivery: 'local',
      contentMode: 'hybrid',
      disabled: false,
      projectOnly: false,
      files: 3,
      managed: 3,
      drift: 0,
      skipped: 0,
      adapters: [],
    },
    {
      id: 'gone',
      path: '/gone',
      delivery: 'local',
      contentMode: 'hybrid',
      disabled: false,
      projectOnly: false,
      files: 3,
      managed: 3,
      drift: 0,
      skipped: 0,
      adapters: [],
    },
  ],
  runs: [
    {
      id: 'r1',
      workspaceId: 'b',
      machineId: 'm',
      rulesVersion: '1.0.0',
      contentMode: 'hybrid',
      result: 'ok',
      startedAt: '2026-12-11T09:00:00.000Z',
      finishedAt: null,
      files: 5,
    },
  ],
  drift: [
    { id: 'd1', workspaceId: 'a', machineId: 'm', path: 'AGENTS.md', expected: 'x', actual: 'y', detectedBy: 'sync', resolvedAt: null, targetId: null },
    { id: 'd2', workspaceId: 'a', machineId: 'm', path: 'OLD.md', expected: 'x', actual: 'y', detectedBy: 'sync', resolvedAt: null, targetId: null },
  ],
  driftFiles: [{ workspaceId: 'a', path: 'AGENTS.md' }],
  targets: [],
};

const switches: Pick<SwitchData, 'rules' | 'tables' | 'history'> = {
  rules: [
    {
      kind: 'rule',
      id: 'shared',
      title: '',
      locked: false,
      defaultOn: true,
      global: 'inherit',
      tableKey: 'k',
      workspaces: [{ id: 'b', choice: 'off' }],
      description: '',
      sourcePath: '',
      group: { kind: 'shared' },
      activation: 'always',
      globs: [],
    },
    {
      kind: 'rule',
      id: 'repo',
      title: '',
      locked: false,
      defaultOn: false,
      global: 'inherit',
      tableKey: 'k',
      workspaces: [],
      description: '',
      sourcePath: '',
      group: { kind: 'repo', name: 'x' },
      activation: 'always',
      globs: [],
    },
  ],
  tables: { k: table },
  history: [{ id: 'shared', kind: 'rule', at: '2026-12-11T12:00:00.000Z', to: 'off', workspaceId: 'b' }],
};

function input(patch: Partial<OverviewInput> = {}): OverviewInput {
  return {
    nowMs: Date.parse('2026-12-12T00:00:00.000Z'),
    core,
    missing: new Set(['/gone']),
    rulesVersion: '1.0.0',
    machineId: 'm',
    week: [session('s1'), session('s2', { rules: 'none', locked: 2 }), session('old', { d: 9 })],
    recent: [session('s1'), session('s2', { rules: 'none' })],
    health: [],
    switches,
    budget: { b: { agentId: 'kiro', total: 1200, level: 'ok', computedAt: 'x' }, gone: { agentId: 'kiro', total: 9, level: 'ok', computedAt: 'x' } },
    ...patch,
  };
}

describe('shapeOverview', () => {
  it('reduces workspaces to status, rules on and the cached budget', () => {
    const report = shapeOverview(input());
    expect(report.repos.map((r) => [r.id, r.status, r.rulesOn, r.budget?.total ?? null])).toEqual([
      ['a', 'drift', 2, null],
      ['b', 'synced', 1, 1200],
      // A missing path is an error and never gets a budget total.
      ['gone', 'error', 2, null],
    ]);
  });

  it('counts only open drift whose file still differs', () => {
    expect(shapeOverview(input()).drift).toEqual({ files: 1, repos: ['a'] });
  });

  it('counts the week from sessions active in the last 7 days', () => {
    expect(shapeOverview(input()).week).toEqual({ sessions: 2, withRules: 1, locked: 2 });
    expect(shapeOverview(input()).rules).toEqual({ total: 2, shared: 1 });
  });

  it('merges runs, sessions and switch changes into one feed, newest first', () => {
    const feed = shapeOverview(input()).feed;
    expect(feed.map((item) => `${item.kind}:${item.id}`)).toEqual(['switch:shared', 'run:r1', 'session:s1', 'session:s2']);
    expect(feed[3]).toMatchObject({ kind: 'session', gotRules: false, calls: 2 });
  });

  it('groups silent hooks by tool', () => {
    const bad = { surface: null, scope: 'workspace', lastSeenAt: null, p95Ms: null, status: 'bad', todo: 't1', problem: null } as const;
    const report = shapeOverview(
      input({
        health: [
          { ...bad, tool: 'kiro', repo: 'a' },
          { ...bad, tool: 'kiro', repo: 'b' },
          { ...bad, tool: 'codex', repo: 'a', status: 'ok' },
        ],
      })
    );
    expect(report.silentHooks).toEqual([{ tool: 'kiro', repos: ['a', 'b'] }]);
  });
});

describe('shapeHookHealth', () => {
  const row = {
    workspace: 'a',
    installed: true,
    scope: 'workspace' as const,
    path: null,
    entries: 1,
    expected: 1,
    lastSeenAt: null,
    events: 0,
    p95Ms: null,
    problems: [],
    actions: [],
  };

  it('lists only enabled tools and picks the to-do text', () => {
    const rows = shapeHookHealth(
      {
        rows: [
          { ...row, target: 'kiro', surface: 'ide' },
          { ...row, target: 'codex' },
          { ...row, target: 'cursor', installed: false },
          { ...row, target: 'claude-code', lastSeenAt: '2026-12-11T00:00:00.000Z', scope: 'user' },
        ],
        hermes: null,
      },
      ['kiro', 'codex', 'claude-code']
    );
    expect(rows.map((r) => [r.tool, r.surface, r.status, r.todo])).toEqual([
      ['kiro', 'ide', 'bad', 't1'],
      ['codex', null, 'bad', 't2'],
      ['claude-code', null, 'ok', 't4'],
    ]);
  });

  it('orders enabled agents and leaves agents-md out', () => {
    expect(enabledAgents(['codex', 'agents-md', 'zeta', 'cursor'])).toEqual(['cursor', 'codex', 'zeta']);
  });
});
