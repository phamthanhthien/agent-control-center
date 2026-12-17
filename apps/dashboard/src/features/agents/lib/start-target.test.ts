import { describe, expect, it } from 'vitest';
import { GLOBAL_WORKSPACE, isGlobal, resolveStartTarget, type TargetDetails } from './start-target';

const repo = 'E:/Dev/acc';
// The registered folder is a package inside a linked worktree on `develop`; the main checkout is on `main`.
const details: TargetDetails = {
  path: `${repo}/.worktrees/acc-develop/packages/acc`,
  shortPath: '~/acc/.worktrees/acc-develop/packages/acc',
  branch: 'develop',
  worktrees: [
    { path: repo, shortPath: '~/acc', branch: 'main', main: true },
    { path: `${repo}/.worktrees/acc-develop`, shortPath: '~/acc/.worktrees/acc-develop', branch: 'develop', main: false },
    { path: `${repo}/.worktrees/acc-feat`, shortPath: '~/acc/.worktrees/acc-feat', branch: 'feat/x', main: false },
  ],
};

describe('GLOBAL_WORKSPACE', () => {
  it('matches the id the server records', () => {
    // The same value as GLOBAL_WORKSPACE_ID of @acc/acp.
    expect(GLOBAL_WORKSPACE).toBe('acc:global');
    expect(isGlobal(GLOBAL_WORKSPACE)).toBe(true);
    expect(isGlobal('acc')).toBe(false);
  });
});

describe('resolveStartTarget', () => {
  it('names the registered folder and its own branch for the current checkout, not the main checkout', () => {
    expect(resolveStartTarget({ workspace: 'acc', mode: 'current', details })).toEqual({
      kind: 'in',
      path: '~/acc/.worktrees/acc-develop/packages/acc',
      branch: 'develop',
    });
  });

  it('names the picked worktree', () => {
    expect(resolveStartTarget({ workspace: 'acc', mode: 'existing', details, folder: `${repo}/.worktrees/acc-feat` })).toEqual({
      kind: 'in',
      path: '~/acc/.worktrees/acc-feat',
      branch: 'feat/x',
    });
    expect(resolveStartTarget({ workspace: 'acc', mode: 'existing', details, folder: 'elsewhere' })).toEqual({ kind: 'unknown' });
  });

  it('names a new worktree by its branch and base', () => {
    expect(resolveStartTarget({ workspace: 'acc', mode: 'worktree', details, branch: ' acc/fix ', base: 'develop' })).toEqual({
      kind: 'worktree',
      repo: 'acc',
      branch: 'acc/fix',
      base: 'develop',
    });
  });

  it('is Global whatever the mode, and unknown before the details arrive', () => {
    expect(resolveStartTarget({ workspace: GLOBAL_WORKSPACE, mode: 'worktree', details: null })).toEqual({ kind: 'global' });
    expect(resolveStartTarget({ workspace: 'acc', mode: 'current', details: null })).toEqual({ kind: 'unknown' });
  });
});
