import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { closeDatabase, openDatabase } from '@acc/db';
import { lintAll } from './commands.js';
import { doctorChecks } from '../doctor/doctorChecks.js';
import { initAcc, readMachine, setKiroCliAgent } from './engine.js';

const saved = { acc: process.env.ACC_HOME, home: process.env.HOME, user: process.env.USERPROFILE };

function setup(profileId: string | null, machineProfiles = ''): string {
  const root = mkdtempSync(path.join(tmpdir(), 'acc-cli-profiles-'));
  const home = path.join(root, 'home');
  const accHome = path.join(root, 'acc-home');
  mkdirSync(home, { recursive: true });
  process.env.ACC_HOME = accHome;
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  initAcc(process.cwd());
  if (machineProfiles) writeFileSync(path.join(accHome, 'machine.yaml'), `${readFileSync(path.join(accHome, 'machine.yaml'), 'utf8')}${machineProfiles}`);
  const db = openDatabase(path.join(accHome, 'acc.db'));
  db.$sqlite
    .prepare("INSERT INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES ('ws', ?, ?, 'local', 'hybrid', '2026-11-01T00:00:00Z')")
    .run(path.join(root, 'repo'), profileId);
  closeDatabase(db);
  return accHome;
}

afterEach(() => {
  for (const [key, value] of [
    ['ACC_HOME', saved.acc],
    ['HOME', saved.home],
    ['USERPROFILE', saved.user],
  ] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

const doctorLines = () => doctorChecks({ workspaces: [], kiroVersion: null, accBin: '/x/bin/acc.js' });

describe('profiles in lint and doctor', () => {
  it('say nothing about profiles when there are none and no workspace uses one', async () => {
    setup(null);
    expect(lintAll(process.cwd()).filter((issue) => issue.message.includes('profile'))).toEqual([]);
    expect((await doctorLines()).filter((line) => line.includes('profile'))).toEqual([]);
  });

  it('warn, without failing, when a workspace uses a profile that is not configured', async () => {
    setup('gone');
    const issues = lintAll(process.cwd()).filter((issue) => issue.message.includes('profile gone'));
    expect(issues).toHaveLength(1);
    expect(issues[0]?.severity).toBe('warn');
    expect(issues[0]?.message).toContain('machine.yaml');
    expect((await doctorLines()).some((line) => line.startsWith('warn workspace ws uses profile gone'))).toBe(true);
  });

  it('stay quiet when the personal config defines that profile', async () => {
    setup('mine', 'profiles:\n  mine:\n    mcp: [codegraph]\n');
    expect(lintAll(process.cwd()).filter((issue) => issue.message.includes('profile'))).toEqual([]);
    expect((await doctorLines()).filter((line) => line.includes('profile'))).toEqual([]);
  });

  it('keep the profiles block when acc init or a machine setting rewrites machine.yaml', () => {
    const accHome = setup(null, 'profiles:\n  mine:\n    mcp: [codegraph]\n');
    initAcc(process.cwd());
    setKiroCliAgent('acc');
    expect(readMachine()?.profiles).toEqual({ mine: { mcp: ['codegraph'] } });
    const raw = parseYaml(readFileSync(path.join(accHome, 'machine.yaml'), 'utf8')) as { profiles?: unknown; kiroCliAgent?: string };
    expect(raw.profiles).toEqual({ mine: { mcp: ['codegraph'] } });
    expect(raw.kiroCliAgent).toBe('acc');
  });
});
