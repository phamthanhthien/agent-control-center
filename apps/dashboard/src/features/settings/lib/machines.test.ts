import type { WorkspacesResponse } from '@acc/server-client/browser';
import { describe, expect, it } from 'vitest';
import { buildMachines, isBehind } from './machines';

type Core = WorkspacesResponse;
const ws = (id: string, extra: Partial<Core['workspaces'][number]> = {}) =>
  ({
    id,
    path: `/w/${id}`,
    delivery: 'local',
    contentMode: 'hybrid',
    drift: 0,
    files: 3,
    managed: 3,
    skipped: 0,
    adapters: [],
    disabled: false,
    projectOnly: false,
    ...extra,
  }) as Core['workspaces'][number];
const run = (machineId: string, workspaceId: string, extra: Partial<Core['runs'][number]> = {}) =>
  ({
    id: `${machineId}-${workspaceId}`,
    machineId,
    workspaceId,
    rulesVersion: '1.2.0',
    contentMode: 'hybrid',
    result: 'ok',
    startedAt: '2026-01-02T00:00:00Z',
    finishedAt: null,
    files: 3,
    ...extra,
  }) as Core['runs'][number];
const drift = (machineId: string, workspaceId: string, resolvedAt: string | null = null) =>
  ({
    id: `${machineId}-${workspaceId}-d`,
    machineId,
    workspaceId,
    path: 'a',
    expected: 'x',
    actual: 'y',
    detectedBy: 'sync',
    resolvedAt,
    targetId: null,
  }) as Core['drift'][number];
const core = (parts: Partial<Core>): Core => ({ ids: [], workspaces: [], runs: [], drift: [], driftFiles: [], targets: [], ...parts });
const local = { machineId: 'm1', os: 'macOS', acc: '0.2.0', node: '22.16.0' };

describe('isBehind', () => {
  it('compares major, minor and patch', () => {
    expect(isBehind('1.0.0', '1.2.0')).toBe(true);
    expect(isBehind('1.2.0', '1.2.0')).toBe(false);
    expect(isBehind('2.0.0', '1.9.9')).toBe(false);
    expect(isBehind('1.2', '1.2.1')).toBe(true);
    expect(isBehind(null, '1.0.0')).toBe(false);
    expect(isBehind('1.0.0', null)).toBe(false);
  });
});

describe('buildMachines', () => {
  it('lists this machine first, even before any run', () => {
    const view = buildMachines(core({}), local, '1.2.0');
    expect(view.cards.map((c) => c.id)).toEqual(['m1']);
    expect(view.cards[0]).toMatchObject({ current: true, os: 'macOS', acc: '0.2.0', firstSeen: null, openDrift: 0, behind: false });
    expect(view.rows).toEqual([]);
  });

  it('is empty without runs and without a local machine', () => {
    expect(buildMachines(core({}), null, null)).toEqual({ cards: [], rows: [] });
  });

  it('reads first and last seen, open drift and behind from the runs', () => {
    const view = buildMachines(
      core({
        workspaces: [ws('a')],
        runs: [
          run('m2', 'a', { startedAt: '2026-01-03T00:00:00Z', rulesVersion: '1.0.0' }),
          run('m2', 'a', { startedAt: '2026-01-01T00:00:00Z', rulesVersion: '1.0.0' }),
          run('m1', 'a'),
        ],
        drift: [drift('m2', 'a'), drift('m2', 'a', '2026-01-02T00:00:00Z')],
      }),
      local,
      '1.2.0'
    );
    expect(view.cards.map((c) => c.id)).toEqual(['m1', 'm2']);
    expect(view.cards[1]).toMatchObject({ firstSeen: '2026-01-01T00:00:00Z', lastSeen: '2026-01-03T00:00:00Z', openDrift: 1, behind: true, os: null });
  });

  it('gives the other machine a status from its own run, and behind wins', () => {
    const view = buildMachines(
      core({
        workspaces: [ws('a'), ws('b'), ws('c')],
        runs: [run('m2', 'a', { result: 'running' }), run('m2', 'b', { result: 'failed' }), run('m2', 'c', { rulesVersion: '1.0.0' })],
        drift: [drift('m2', 'a')],
      }),
      local,
      '1.2.0'
    );
    expect(Object.fromEntries(view.rows.map((r) => [r.workspaceId, r.status]))).toEqual({ a: 'drift', b: 'error', c: 'behind' });
  });

  it('marks a missing folder on this machine as an error', () => {
    const view = buildMachines(core({ workspaces: [ws('a'), ws('b')], runs: [run('m1', 'a'), run('m1', 'b')] }), local, '1.2.0', new Set(['a']));
    const rows = Object.fromEntries(view.rows.map((r) => [r.workspaceId, r]));
    expect(rows.a).toMatchObject({ status: 'error', pathMissing: true });
    expect(rows.b).toMatchObject({ status: 'synced', pathMissing: false });
  });

  it('shows a disabled workspace as disabled and drift on this machine as drift', () => {
    const view = buildMachines(core({ workspaces: [ws('a', { disabled: true }), ws('b', { drift: 2 })], runs: [run('m1', 'a'), run('m1', 'b')] }), local, null);
    expect(view.rows.map((r) => r.status)).toEqual(['disabled', 'drift']);
  });
});
