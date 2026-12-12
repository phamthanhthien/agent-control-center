import { describe, expect, it } from 'vitest';
import type { HookHealthRow } from '@acc/server-client/browser';
import { repoOptions, sessionsState } from './sessions-state';

const row = (patch: Partial<HookHealthRow>): HookHealthRow => ({
  tool: 'kiro',
  repo: 'a',
  surface: null,
  scope: 'workspace',
  lastSeenAt: null,
  p95Ms: null,
  status: 'ok',
  todo: 'none',
  problem: null,
  ...patch,
});

describe('sessionsState', () => {
  it('shows data when any session exists', () => expect(sessionsState(3, [])).toBe('data'));
  it('asks to install hooks when none are on', () => expect(sessionsState(0, [row({ status: 'off' })])).toBe('nohooks'));
  it('waits for events when hooks are on', () => expect(sessionsState(0, [row({})])).toBe('noevents'));
  it('flags silent codex hooks', () => expect(sessionsState(0, [row({ tool: 'codex', status: 'bad' })])).toBe('silent'));
  it('treats a missing database like no sessions', () => {
    expect(sessionsState(null, [row({})])).toBe('noevents');
    expect(sessionsState(null, [])).toBe('nohooks');
  });
});

describe('repoOptions', () => {
  it('merges hook repos and session repos, sorted and unique', () => {
    expect(repoOptions([row({ repo: 'b' }), row({ repo: 'a' })], ['c', 'a'])).toEqual(['a', 'b', 'c']);
  });
});
