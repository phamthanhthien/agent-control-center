import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadProfiles, machineGatewaySettings, machineProfiles, unknownProfileWarnings } from './profiles.js';

const BASE = 'schemaVersion: 1\nrulesVersion: 1.0.0\nowner: team\nsource: { type: local }\n';

function temp(): string {
  return realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-profiles-')));
}

function setup(configExtra: string, machineYaml?: string): { root: string; env: NodeJS.ProcessEnv } {
  const root = temp();
  const home = temp();
  mkdirSync(path.join(root, 'registry'));
  writeFileSync(path.join(root, 'acc.config.yaml'), BASE + configExtra);
  if (machineYaml !== undefined) writeFileSync(path.join(home, 'machine.yaml'), machineYaml);
  return { root, env: { ACC_HOME: home } };
}

describe('personal profiles', () => {
  it('returns no profiles when neither file has any', () => {
    const { root, env } = setup('');
    expect(loadProfiles(root, env)).toEqual({});
    expect(machineProfiles(env)).toEqual({});
  });

  it('reads profiles from machine.yaml even without a machineId', () => {
    const { root, env } = setup('', 'profiles:\n  mine:\n    mcp: [codegraph]\n');
    expect(loadProfiles(root, env)).toEqual({ mine: { mcp: ['codegraph'] } });
  });

  it('still reads a profiles block from the root acc.config.yaml', () => {
    const { root, env } = setup('profiles:\n  fromroot:\n    mcp: [a]\n');
    expect(Object.keys(loadProfiles(root, env))).toEqual(['fromroot']);
  });

  it('lets the personal profile win per id and keeps the other root ids', () => {
    const { root, env } = setup(
      'profiles:\n  shared:\n    mcp: [root]\n  only-root:\n    mcp: [x]\n',
      'profiles:\n  shared:\n    mcp: [personal]\n  only-mine: {}\n'
    );
    expect(loadProfiles(root, env)).toEqual({ shared: { mcp: ['personal'] }, 'only-root': { mcp: ['x'] }, 'only-mine': {} });
  });

  it('ignores a malformed profiles value', () => {
    const { root, env } = setup('', 'profiles: [1, 2]\n');
    expect(loadProfiles(root, env)).toEqual({});
  });

  it('warns only for a profile id that is not configured', () => {
    const rows = [
      { id: 'a', profileId: null },
      { id: 'b', profileId: 'known' },
      { id: 'c', profileId: 'gone' },
    ];
    expect(unknownProfileWarnings(rows, { known: {} })).toEqual([expect.stringContaining('workspace c uses profile gone')]);
    expect(unknownProfileWarnings([{ id: 'a', profileId: null }], {})).toEqual([]);
    expect(unknownProfileWarnings(rows, { known: {} })[0]).toContain('machine.yaml');
  });
});

describe('machine gateway settings', () => {
  it('reads gateway.maxResultBytes and ignores anything that is not a positive whole number', () => {
    expect(machineGatewaySettings(setup('').env)).toEqual({});
    expect(machineGatewaySettings(setup('', 'gateway:\n  maxResultBytes: 4096\n').env)).toEqual({ maxResultBytes: 4096 });
    for (const bad of ['0', '-5', '1.5', '"big"', 'null'])
      expect(machineGatewaySettings(setup('', `gateway:\n  maxResultBytes: ${bad}\n`).env), bad).toEqual({});
    expect(machineGatewaySettings(setup('', 'gateway: [\n').env)).toEqual({});
  });
});
