import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { detectStack, firstLocation, parseToolVersion, readMachinesCore, readOnboardingCore, toolSpecs, workspaceSummary } from './setup-data.js';

describe('setup helpers', () => {
  it('takes the first version number of a --version output', () => {
    expect(parseToolVersion('kiro 1.2.3 (build 9)')).toBe('1.2.3');
    expect(parseToolVersion('Python 3.12')).toBe('3.12');
    expect(parseToolVersion('no digits')).toBe('\u2014');
    expect(parseToolVersion(null)).toBe('\u2014');
  });

  it('takes the first line of which/where', () => {
    expect(firstLocation('/usr/bin/a\n/opt/a')).toBe('/usr/bin/a');
    expect(firstLocation('')).toBeNull();
    expect(firstLocation(null)).toBeNull();
  });

  it('looks for python3 except on Windows', () => {
    expect(toolSpecs('linux').find((t) => t.key === 'python')?.bin).toBe('python3');
    expect(toolSpecs('win32').find((t) => t.key === 'python')?.bin).toBe('python');
  });

  it('words the workspace summary', () => {
    expect(workspaceSummary('main', false, 0)).toBe('Branch main \u00b7 git clean \u00b7 0 AI-config files already tracked');
    expect(workspaceSummary('dev', true, 2)).toBe('Branch dev \u00b7 git dirty \u00b7 2 AI-config files already tracked (ACC will skip them)');
  });
});

describe('setup reads from a home and a registry', () => {
  let dir = '';
  let home = '';
  let root = '';
  const previousHome = process.env.ACC_HOME;
  beforeAll(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'acc-setup-'));
    home = path.join(dir, 'home');
    root = path.join(dir, 'root');
    mkdirSync(home, { recursive: true });
    process.env.ACC_HOME = home;
    writeFileSync(path.join(home, 'machine.yaml'), 'machineId: box-1\nhostname: box\nplatform: linux\naccPath: /x\n');
    mkdirSync(root, { recursive: true });
    writeFileSync(
      path.join(root, 'acc.config.yaml'),
      'schemaVersion: 1\nrulesVersion: 1.2.0\nowner: team\nsource: { type: local, path: . }\ntargets:\n  - { id: kiro, use: builtin:kiro, enabled: true }\n  - { id: cursor, use: builtin:cursor, enabled: false }\n'
    );
    mkdirSync(path.join(root, 'registry', 'rules'), { recursive: true });
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ devDependencies: { typescript: '5', tailwindcss: '4' } }));
    writeFileSync(path.join(dir, 'turbo.json'), '{}');
  });
  afterAll(() => {
    if (previousHome === undefined) delete process.env.ACC_HOME;
    else process.env.ACC_HOME = previousHome;
    rmSync(dir, { recursive: true, force: true });
  });

  it('detects the stack of a folder', () => {
    expect(detectStack(dir)).toEqual(['TypeScript', 'Turborepo', 'Tailwind']);
    expect(detectStack(path.join(dir, 'nope'))).toEqual([]);
  });

  it('reports this machine and the rules version', async () => {
    const report = await readMachinesCore({ version: '0.2.0', home, root });
    expect(report.rulesVersion).toBe('1.2.0');
    expect(report.missingWorkspaces).toEqual([]);
    expect(report.local).toMatchObject({ machineId: 'box-1', hostname: 'box', acc: '0.2.0' });
    expect((await readMachinesCore({ version: '0.0.0', home: path.join(dir, 'empty'), root })).local).toBeNull();
    expect((await readMachinesCore({ version: '0.0.0', home, root })).local?.acc).toBeNull();
  });

  it('reports the onboarding facts without a database', async () => {
    const report = await readOnboardingCore({ home, root });
    expect(report.machine).toMatchObject({ machineId: 'box-1', hostname: 'box' });
    expect(report.registry).toMatchObject({ valid: true, version: '1.2.0' });
    expect(report.targets).toEqual({ kiro: true, cursor: false });
    expect(report.defaults.delivery).toBeTruthy();
    expect(report.dbExists).toBe(false);
    expect(report.workspace).toEqual({ path: '', stack: [], summary: null, hasRepo: false });
    expect(report.tools.map((t) => t.key)).toContain('kiro');
  });
});
