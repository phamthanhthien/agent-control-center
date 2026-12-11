import { describe, expect, it } from 'vitest';
import { filterRepos, openDrift, statusCounts, statusOf, toRepos, type Repo } from './workspaces-state';
import { withFilter, workspacesSearchSchema } from './workspaces-search';

const NOW = Date.parse('2026-05-20T12:00:00Z');

const repo = (over: Partial<Repo> & { id: string }): Repo => ({
  path: `/work/${over.id}`,
  delivery: 'commit',
  contentMode: 'files',
  disabled: false,
  projectOnly: false,
  files: 4,
  drift: 0,
  adapters: ['kiro'],
  status: 'synced',
  rulesVersion: '1.0.0',
  lastMachine: 'pc',
  lastSyncAt: '2026-05-20T10:00:00Z',
  ...over,
});

describe('statusOf', () => {
  it('ranks disabled, drift, error, running and synced', () => {
    expect(statusOf({ disabled: true, drift: 3, files: 1 }, { result: 'ok' })).toBe('disabled');
    expect(statusOf({ disabled: false, drift: 3, files: 1 }, { result: 'failed' })).toBe('drift');
    expect(statusOf({ disabled: false, drift: 0, files: 1 }, { result: 'failed' })).toBe('error');
    expect(statusOf({ disabled: false, drift: 0, files: 1 }, { result: 'running' })).toBe('running');
    expect(statusOf({ disabled: false, drift: 0, files: 1 }, { result: 'ok' })).toBe('synced');
  });

  it('treats a workspace that never synced and has no files as disabled', () => {
    expect(statusOf({ disabled: false, drift: 0, files: 0 }, undefined)).toBe('disabled');
    expect(statusOf({ disabled: false, drift: 0, files: 2 }, undefined)).toBe('synced');
  });
});

describe('toRepos', () => {
  it('takes the newest run of each workspace as its last sync', () => {
    const row = {
      id: 'a',
      path: '/a',
      delivery: 'commit',
      contentMode: 'files',
      disabled: false,
      projectOnly: false,
      files: 2,
      managed: 2,
      drift: 0,
      skipped: 0,
      adapters: ['kiro'],
    };
    const run = (id: string, startedAt: string, rulesVersion: string) => ({
      id,
      workspaceId: 'a',
      machineId: 'pc',
      rulesVersion,
      contentMode: 'files',
      result: 'ok',
      startedAt,
      finishedAt: null,
      files: 2,
    });
    const [one] = toRepos({ workspaces: [row], runs: [run('r2', '2026-05-02T00:00:00Z', '2.0'), run('r1', '2026-05-01T00:00:00Z', '1.0')] });
    expect(one).toMatchObject({ id: 'a', status: 'synced', rulesVersion: '2.0', lastSyncAt: '2026-05-02T00:00:00Z', lastMachine: 'pc' });
  });
});

describe('openDrift', () => {
  const event = (id: string, workspaceId: string, path: string, resolvedAt: string | null) => ({
    id,
    workspaceId,
    machineId: 'pc',
    path,
    expected: 'aaaaaaaa',
    actual: 'bbbbbbbb',
    detectedBy: 'hook',
    resolvedAt,
    targetId: 'kiro',
  });
  it('keeps unresolved events whose file still drifts', () => {
    const core = {
      drift: [event('1', 'a', 'x.md', null), event('2', 'a', 'y.md', null), event('3', 'a', 'z.md', '2026-05-01T00:00:00Z'), event('4', 'b', 'x.md', null)],
      driftFiles: [
        { workspaceId: 'a', path: 'x.md' },
        { workspaceId: 'a', path: 'z.md' },
        { workspaceId: 'b', path: 'x.md' },
      ],
    };
    expect(openDrift(core).map((d) => d.id)).toEqual(['1', '4']);
    expect(openDrift(core, 'a').map((d) => d.id)).toEqual(['1']);
  });
});

describe('filterRepos', () => {
  const repos = [
    repo({ id: 'beta', status: 'synced', lastSyncAt: '2026-05-20T11:00:00Z' }),
    repo({ id: 'alpha', status: 'drift', drift: 2, adapters: ['cursor'], lastSyncAt: '2026-05-19T11:00:00Z' }),
    repo({ id: 'gamma', status: 'disabled', lastSyncAt: null, lastMachine: null }),
    repo({ id: 'delta', status: 'drift', drift: 5, lastSyncAt: '2026-05-10T11:00:00Z' }),
  ];

  it('sorts drift first, most drift first, by default', () => {
    expect(filterRepos(repos, {}, NOW).map((r) => r.id)).toEqual(['delta', 'alpha', 'beta', 'gamma']);
  });

  it('sorts by name and by most recent sync', () => {
    expect(filterRepos(repos, { sort: 'name' }, NOW).map((r) => r.id)).toEqual(['alpha', 'beta', 'delta', 'gamma']);
    expect(filterRepos(repos, { sort: 'sync' }, NOW).map((r) => r.id)).toEqual(['beta', 'alpha', 'delta', 'gamma']);
  });

  it('filters by status, adapter and text', () => {
    expect(filterRepos(repos, { status: 'drift' }, NOW).map((r) => r.id)).toEqual(['delta', 'alpha']);
    expect(filterRepos(repos, { adapter: 'cursor' }, NOW).map((r) => r.id)).toEqual(['alpha']);
    expect(filterRepos(repos, { q: ' GAMMA ' }, NOW).map((r) => r.id)).toEqual(['gamma']);
    expect(filterRepos(repos, { q: '/work/beta' }, NOW).map((r) => r.id)).toEqual(['beta']);
  });

  it('counts each status chip', () => {
    expect(statusCounts(repos)).toEqual({ all: 4, drift: 2, synced: 1, disabled: 1 });
  });
});

describe('workspaces search', () => {
  it('drops bad values and keeps text filters that look like numbers', () => {
    expect(workspacesSearchSchema.parse({ tab: 'nope', status: 'x', sort: 'name', q: 123 })).toEqual({ sort: 'name', q: '123' });
  });

  it('leaves a default out of the URL', () => {
    expect(withFilter({ status: 'drift' }, 'status', 'all')).toEqual({});
    expect(withFilter({}, 'sort', 'drift')).toEqual({});
    expect(withFilter({}, 'q', 'abc')).toEqual({ q: 'abc' });
    expect(withFilter({ adapter: 'kiro' }, 'adapter', 'all')).toEqual({});
  });
});
