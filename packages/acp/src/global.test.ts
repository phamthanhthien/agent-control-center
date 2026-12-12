import { existsSync, mkdtempSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { GLOBAL_WORKSPACE_ID, ensureGlobalScratchDir, globalScratchDir, isGlobalWorkspace } from './global.js';

describe('global workspace', () => {
  it('tells the Global id from a registered one', () => {
    expect(isGlobalWorkspace(GLOBAL_WORKSPACE_ID)).toBe(true);
    expect(isGlobalWorkspace('agent-control-center')).toBe(false);
    expect(isGlobalWorkspace(null)).toBe(false);
    expect(isGlobalWorkspace(undefined)).toBe(false);
  });

  it('creates the scratch folder under the ACC home', () => {
    const home = mkdtempSync(path.join(tmpdir(), 'acc-home-'));
    expect(globalScratchDir(home)).toBe(path.join(home, 'scratch'));
    expect(existsSync(globalScratchDir(home))).toBe(false);
    const dir = ensureGlobalScratchDir(home);
    expect(statSync(dir).isDirectory()).toBe(true);
    // A second call finds it and does not fail.
    expect(ensureGlobalScratchDir(home)).toBe(dir);
  });
});
