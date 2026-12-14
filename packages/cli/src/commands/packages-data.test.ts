import { describe, expect, it } from 'vitest';
import type { DashboardSnapshot } from '@acc/db';
import { buildVersions, createUpdateStaging, kindOfSubject, readReleases, stripSubject, type GitReader } from './packages-data.js';
import type { UpdatePlan } from '../install/service.js';

const plan = (key: string) => ({ key }) as unknown as UpdatePlan;

describe('commit subjects', () => {
  it('sort into added, removed and changed', () => {
    expect(kindOfSubject('feat(rules): add x')).toBe('added');
    expect(kindOfSubject('Add a rule')).toBe('added');
    expect(kindOfSubject('revert: y')).toBe('removed');
    expect(kindOfSubject('chore: remove stale prompt')).toBe('removed');
    expect(kindOfSubject('fix: wording')).toBe('changed');
  });

  it('lose the conventional-commit prefix', () => {
    expect(stripSubject('feat(rules)!: add x')).toBe('add x');
    expect(stripSubject('plain subject')).toBe('plain subject');
  });
});

describe('release tags', () => {
  const git: GitReader = (args) => {
    if (args[0] === 'tag') return 'rules@1.1.0\nrules@1.0.0\n';
    if (args[0] === 'log' && args.includes('--format=%h|%cI')) return `abc1234|${args[3] === 'rules@1.1.0' ? '2026-02-01T00:00:00Z' : 'not a date'}\n`;
    if (args[0] === 'log' && args.includes('rules@1.0.0..rules@1.1.0')) return 'feat: add a\nfix: b\n';
    if (args[0] === 'log' && args.includes('rules@1.0.0')) return 'chore: first\n';
    return '';
  };

  it('list newest first with the commits since the previous tag', () => {
    const releases = readReleases(git, '1.1.0');
    expect(releases.map((r) => [r.tag, r.latest])).toEqual([
      ['rules@1.1.0', true],
      ['rules@1.0.0', false],
    ]);
    expect(releases[0]?.items).toEqual([
      { kind: 'added', text: 'add a' },
      { kind: 'changed', text: 'b' },
    ]);
    expect(releases[0]?.at).toBe(Date.parse('2026-02-01T00:00:00Z'));
    expect(releases[1]?.at).toBeNull();
  });

  it('are empty without tags', () => {
    expect(readReleases(() => '', '1.0.0')).toEqual([]);
  });
});

describe('versions matrix', () => {
  const snapshot = {
    repos: [
      { id: 'a', rulesVersion: '1.1.0', lastMachine: 'm1', drift: 2 },
      { id: 'b', rulesVersion: '1.0.0', lastMachine: 'm2', drift: 0 },
    ],
    runs: [
      { id: '1', workspaceId: 'a', machineId: 'm1', rulesVersion: '1.1.0', result: 'ok', startedAt: '2026-02-02T00:00:00Z', finishedAt: null },
      { id: '2', workspaceId: 'b', machineId: 'm2', rulesVersion: '1.0.0', result: 'failed', startedAt: '2026-02-01T00:00:00Z', finishedAt: null },
      { id: '3', workspaceId: 'b', machineId: 'm1', rulesVersion: '1.0.0', result: 'ok', startedAt: '2026-01-01T00:00:00Z', finishedAt: null },
    ],
    events: [],
  } as unknown as DashboardSnapshot;

  it('marks drift, errors and workspaces that never synced on a machine', () => {
    const data = buildVersions({ snapshot, latest: '1.1.0', counts: { rules: 1, skills: 2, prompts: 3 }, git: () => '' });
    expect(data.machines).toEqual(['m1', 'm2']);
    expect(data.matrix[0]?.cells).toEqual([
      { version: '1.1.0', state: 'drift', drift: 2 },
      { version: null, state: 'none', drift: 0 },
    ]);
    expect(data.matrix[1]?.cells.map((c) => c.state)).toEqual(['synced', 'error']);
    expect(data.releasedAt).toBeNull();
  });

  it('counts workspaces and machines per version, newest version first', () => {
    const data = buildVersions({ snapshot, latest: '1.1.0', counts: { rules: 0, skills: 0, prompts: 0 }, git: () => '' });
    expect(data.distribution).toEqual([
      { version: '1.1.0', workspaces: 1, machines: 1 },
      { version: '1.0.0', workspaces: 1, machines: 1 },
    ]);
  });
});

describe('update staging', () => {
  it('hands back a plan until it is dropped or expires', () => {
    let now = 0;
    const staging = createUpdateStaging(() => now);
    staging.put('t1', plan('skill:a'));
    expect(staging.take('t1')?.key).toBe('skill:a');
    staging.drop('t1');
    expect(staging.take('t1')).toBeNull();
    staging.put('t2', plan('skill:b'));
    now += 16 * 60_000;
    expect(staging.take('t2')).toBeNull();
  });

  it('keeps at most 20 previews', () => {
    const staging = createUpdateStaging(() => 0);
    for (let i = 0; i < 25; i++) staging.put(`t${i}`, plan(`skill:s${i}`));
    expect(staging.take('t0')).toBeNull();
    expect(staging.take('t24')).not.toBeNull();
  });
});
