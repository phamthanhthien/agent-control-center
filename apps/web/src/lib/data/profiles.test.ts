import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { readMcpData } from './integrations';
import { readOnboardingData } from './system';

const saved = { home: process.env.ACC_HOME, root: process.env.ACC_ROOT };
const BASE = 'schemaVersion: 1\nrulesVersion: 1.0.0\nowner: team\nsource: { type: local }\n';

function setup(configExtra: string, machineExtra: string): void {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-web-profiles-root-')));
  const home = realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-web-profiles-home-')));
  mkdirSync(path.join(root, 'registry', 'mcp'), { recursive: true });
  writeFileSync(path.join(root, 'acc.config.yaml'), BASE + configExtra);
  writeFileSync(path.join(root, 'registry', 'mcp', 'servers.yaml'), 'servers:\n  codegraph:\n    command: codegraph\n');
  writeFileSync(path.join(home, 'machine.yaml'), `machineId: m1\nmemberId: me\nplatform: darwin\nhostname: h\naccPath: ${root}\n${machineExtra}`);
  process.env.ACC_HOME = home;
  process.env.ACC_ROOT = root;
}

afterEach(() => {
  if (saved.home === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = saved.home;
  if (saved.root === undefined) delete process.env.ACC_ROOT;
  else process.env.ACC_ROOT = saved.root;
});

describe('dashboard loaders and personal profiles', () => {
  it('work with zero profiles', async () => {
    setup('', '');
    const onboarding = await readOnboardingData();
    expect(onboarding.profiles).toEqual([]);
    expect(onboarding.defaults.profile).toBe('');
    const mcp = await readMcpData();
    expect(mcp.servers.find((server) => server.id === 'codegraph')?.profiles).toEqual([]);
  });

  it('return the personal profile and let it override a root profile with the same id', async () => {
    setup('profiles:\n  shared:\n    mcp: [other]\n', 'profiles:\n  shared:\n    mcp: [codegraph]\n  mine:\n    mcp: [codegraph]\n');
    const onboarding = await readOnboardingData();
    expect(onboarding.profiles.sort()).toEqual(['mine', 'shared']);
    const mcp = await readMcpData();
    expect(mcp.servers.find((server) => server.id === 'codegraph')?.profiles.sort()).toEqual(['mine', 'shared']);
  });
});
