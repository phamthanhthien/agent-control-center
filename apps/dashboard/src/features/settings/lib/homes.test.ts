import { describe, expect, it } from 'vitest';
import type { HomePullPreview } from '@acc/server-client/browser';
import { canPull, clip, holdsOf, homeCommand, pullBadge } from './homes';

const counts = { rules: 3, skills: 0, prompts: 1, agents: 0, teams: 0, workspaces: 2, project: 0, memory: 4 };
const pull = (patch: Partial<HomePullPreview>): HomePullPreview => ({
  id: 'acme',
  state: 'ready',
  from: 'a',
  to: 'b',
  commits: [],
  stat: [],
  reason: null,
  ...patch,
});

describe('what a home holds', () => {
  it('lists the kinds that have files, in a fixed order', () => {
    expect(holdsOf(counts).map((item) => [item.key, item.count])).toEqual([
      ['rules', 3],
      ['prompts', 1],
      ['workspaces', 2],
      ['memory', 4],
    ]);
    expect(holdsOf({ ...counts, rules: 0, prompts: 0, workspaces: 0, memory: 0 })).toEqual([]);
  });
});

describe('pull badge', () => {
  it('says nothing before the first check', () => {
    expect(pullBadge(undefined)).toBeNull();
  });

  it('names up to date, waiting (one or many), blocked and failed', () => {
    expect(pullBadge({ kind: 'result', pull: pull({ state: 'current' }) })).toEqual({ tone: 'ok', label: 'v.hm_up_to_date' });
    expect(pullBadge({ kind: 'result', pull: pull({ commits: ['1 a'] }) })).toEqual({ tone: 'wait', label: 'v.hm_pull_waiting_one' });
    expect(pullBadge({ kind: 'result', pull: pull({ commits: ['1 a', '2 b', '3 c'] }) })).toEqual({ tone: 'wait', label: 'v.hm_pull_waiting_n', n: 3 });
    expect(pullBadge({ kind: 'result', pull: pull({ state: 'blocked', reason: 'edited' }) })).toEqual({ tone: 'blocked', label: 'v.hm_pull_blocked' });
    expect(pullBadge({ kind: 'error', message: 'offline' })).toEqual({ tone: 'error', label: 'v.hm_pull_failed' });
  });
});

describe('who can be pulled', () => {
  it('is a clone whose folder is still there', () => {
    expect(canPull({ url: 'git@github.com:acme/home.git', status: 'ok' })).toBe(true);
    expect(canPull({ url: 'git@github.com:acme/home.git', status: 'invalid' })).toBe(true);
    expect(canPull({ url: 'git@github.com:acme/home.git', status: 'missing' })).toBe(false);
    expect(canPull({ url: null, status: 'ok' })).toBe(false);
  });
});

describe('clip', () => {
  it('keeps the first lines and counts the rest', () => {
    expect(clip([1, 2, 3, 4, 5], 3)).toEqual({ shown: [1, 2, 3], more: 2 });
    expect(clip([1, 2], 3)).toEqual({ shown: [1, 2], more: 0 });
    expect(clip([], 3)).toEqual({ shown: [], more: 0 });
  });
});

describe('the command a dialog stands for', () => {
  it('writes acc home add with the source and ref, quoting what needs it', () => {
    expect(homeCommand('add', { source: 'git@github.com:acme/home.git', ref: 'main' })).toBe('acc home add git@github.com:acme/home.git --ref main');
    expect(homeCommand('add', { source: 'C:\\My Work\\home' })).toBe('acc home add "C:\\My Work\\home"');
    expect(homeCommand('add', { source: '/work/"x"' })).toBe('acc home add "/work/x"');
    expect(homeCommand('add', {})).toBe('acc home add <path|git-url>');
  });

  it('writes acc home pull and remove with the id', () => {
    expect(homeCommand('pull', { id: 'acme' })).toBe('acc home pull acme');
    expect(homeCommand('remove', { id: 'acme' })).toBe('acc home remove acme');
    expect(homeCommand('remove', { id: 'acme', deleteClone: true })).toBe('acc home remove acme --delete');
  });
});
