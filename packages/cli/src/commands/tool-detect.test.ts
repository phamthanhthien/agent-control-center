import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { chooseTargets, describeChoice, detectInstalledTools, filterTargetIds, findOnPath } from './tool-detect.js';
import { initAcc, readMachine } from './engine.js';
import { syncUser } from './userInstall.js';
import { installHooks, defaultHookTargets } from '../hooks/hooks.js';
import { setTargetEnabled } from './targets.js';

const previous = process.env.ACC_HOME;
afterEach(() => {
  if (previous === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = previous;
});

const temp = (name: string): string => mkdtempSync(path.join(tmpdir(), `acc-${name}-`));

/** A fake machine: an empty HOME and a bin folder on PATH holding the named executables (`.cmd` files on Windows). */
function machine(bins: string[]): { home: string; env: NodeJS.ProcessEnv } {
  const home = temp('home');
  const bin = temp('bin');
  for (const name of bins) {
    const file = path.join(bin, process.platform === 'win32' ? `${name}.cmd` : name);
    writeFileSync(file, '#!/bin/sh\n');
    chmodSync(file, 0o755);
  }
  return { home, env: { PATH: bin } };
}

const ids = (list: { id: string; found: boolean }[]): string[] => list.filter((item) => item.found).map((item) => item.id);

describe('detectInstalledTools', () => {
  it.each([
    ['kiro only', ['kiro'], ['kiro']],
    ['kiro-cli only', ['kiro-cli'], ['kiro']],
    ['cursor only', ['cursor'], ['cursor']],
    ['none', [], []],
    ['all', ['cursor', 'kiro', 'claude', 'codex', 'hermes'], ['cursor', 'kiro', 'claude-code', 'codex', 'hermes']],
  ])('%s', (_name, bins, expected) => {
    const { home, env } = machine(bins);
    expect(ids(detectInstalledTools({ platform: process.platform, home, env, systemRoot: home }))).toEqual(expected);
  });

  it('finds a macOS app bundle and ignores a ~/.cursor folder that ACC itself would create', () => {
    const { home, env } = machine([]);
    mkdirSync(path.join(home, '.cursor'), { recursive: true });
    expect(ids(detectInstalledTools({ platform: 'darwin', home, env, systemRoot: home }))).toEqual([]);
    mkdirSync(path.join(home, 'Applications', 'Kiro.app'), { recursive: true });
    expect(ids(detectInstalledTools({ platform: 'darwin', home, env, systemRoot: home }))).toEqual(['kiro']);
  });

  it('tries each PATHEXT extension on Windows', () => {
    const bin = temp('winbin');
    writeFileSync(path.join(bin, 'claude.CMD'), '');
    expect(findOnPath('claude', 'win32', { Path: bin, PATHEXT: '.EXE;.CMD' })).toBe(path.join(bin, 'claude.CMD'));
    expect(findOnPath('claude', 'win32', { Path: bin, PATHEXT: '.EXE' })).toBeNull();
  });
});

describe('chooseTargets', () => {
  const kiroOnly = (): ReturnType<typeof detectInstalledTools> => {
    const { home, env } = machine(['kiro']);
    return detectInstalledTools({ platform: process.platform, home, env, systemRoot: home });
  };

  it('keeps only detected tools and says which were skipped', () => {
    const found = kiroOnly();
    const choice = chooseTargets(found);
    expect(choice.chosen).toEqual(['kiro']);
    const lines = describeChoice(choice, found);
    expect(lines).toContain('skip cursor (not installed)');
    expect(lines.find((line) => line.startsWith('use kiro'))).toBeDefined();
  });

  it('chooses nothing on a machine with no tool', () => {
    const { home, env } = machine([]);
    expect(chooseTargets(detectInstalledTools({ platform: process.platform, home, env, systemRoot: home })).chosen).toEqual([]);
  });

  it('lets an explicit target win, installed or not, and rejects an unknown one', () => {
    const found = kiroOnly();
    const choice = chooseTargets(found, ['cursor']);
    expect(choice.chosen).toEqual(['cursor']);
    expect(describeChoice(choice, found)).toContain('use cursor (not installed, chosen with --target)');
    expect(describeChoice(choice, found).find((line) => line.startsWith('skip kiro'))).toBe('skip kiro (not selected)');
    expect(() => chooseTargets(found, ['vim'])).toThrow(/Unknown target/);
  });
});

describe('filterTargetIds', () => {
  const targets = [
    { id: 'cursor', use: 'builtin:cursor', enabled: true },
    { id: 'kiro', use: 'builtin:kiro', enabled: true },
    { id: 'agents-md', use: 'builtin:agents-md', enabled: true },
    { id: 'codex', use: 'builtin:codex', enabled: false },
  ];
  it('leaves the config alone when the machine has no choice, and drops absent tools otherwise', () => {
    expect(filterTargetIds(targets, undefined).map((t) => t.id)).toEqual(['cursor', 'kiro', 'agents-md']);
    expect(filterTargetIds(targets, ['kiro']).map((t) => t.id)).toEqual(['kiro', 'agents-md']);
    expect(filterTargetIds(targets, []).map((t) => t.id)).toEqual(['agents-md']);
  });
});

describe('a Kiro-only machine', () => {
  function kiroOnlyHome(): { home: string } {
    const home = temp('uhome');
    process.env.ACC_HOME = temp('uacc');
    initAcc(process.cwd(), { targets: ['kiro'] });
    return { home };
  }

  it('records the chosen targets in machine.yaml and keeps them on a second init', () => {
    kiroOnlyHome();
    expect(readMachine()?.targets).toEqual(['kiro']);
    initAcc(process.cwd());
    expect(readMachine()?.targets).toEqual(['kiro']);
  });

  it('syncUser writes no Cursor file or folder', () => {
    const { home } = kiroOnlyHome();
    syncUser({ home, accRoot: process.cwd(), workspacePaths: [] });
    expect(existsSync(path.join(home, '.cursor'))).toBe(false);
    expect(existsSync(path.join(home, '.kiro', 'settings', 'mcp.json'))).toBe(true);
  });

  it('syncUser with an explicit target still writes it', () => {
    const { home } = kiroOnlyHome();
    syncUser({ home, accRoot: process.cwd(), workspacePaths: [], targets: ['cursor'] });
    expect(existsSync(path.join(home, '.cursor', 'mcp.json'))).toBe(true);
  });

  it('hooks default to the chosen tools', () => {
    kiroOnlyHome();
    expect(defaultHookTargets()).toEqual(['kiro']);
    const home = temp('hhome');
    const result = installHooks({ workspaces: [], targets: undefined, scope: 'user', dryRun: true, home });
    expect(result.items).toEqual([]);
  });

  it('enabling a target adds it back to the machine list', () => {
    kiroOnlyHome();
    const root = temp('root');
    process.env.ACC_ROOT = root;
    writeFileSync(
      path.join(root, 'acc.config.yaml'),
      'schemaVersion: 1\nrulesVersion: 1.0.0\nowner: me\nsource: { type: local, path: . }\ndefaults: { delivery: local, scope: workspace, contentMode: hybrid }\ntargets:\n  - { id: cursor, use: builtin:cursor, enabled: false }\n'
    );
    setTargetEnabled(root, 'cursor', true);
    expect(readFileSync(path.join(root, 'acc.config.yaml'), 'utf8')).toContain('enabled: true');
    expect(readMachine()?.targets).toEqual(['kiro', 'cursor']);
    delete process.env.ACC_ROOT;
  });
});

describe('no machine choice', () => {
  it('keeps the old behaviour: Cursor and Kiro both', () => {
    const home = temp('uhome');
    process.env.ACC_HOME = temp('uacc');
    initAcc(process.cwd());
    expect(readMachine()?.targets).toBeUndefined();
    syncUser({ home, accRoot: process.cwd(), workspacePaths: [] });
    expect(existsSync(path.join(home, '.cursor', 'mcp.json'))).toBe(true);
  });
});
