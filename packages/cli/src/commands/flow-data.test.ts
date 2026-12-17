import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase } from '@acc/db';
import type { ArchifyRunner } from '../archify/build.js';
import { initAcc } from './engine.js';
import { createFlowServices } from './flow-data.js';

const saved = { acc: process.env.ACC_HOME, home: process.env.HOME };
const roots: string[] = [];

/** One registered workspace `app` with a spec folder `001-login` that has a spec.md. */
function setup(): { home: string; repo: string } {
  const root = mkdtempSync(path.join(tmpdir(), 'acc-flow-'));
  roots.push(root);
  const repo = path.join(root, 'repo');
  mkdirSync(path.join(root, 'home'), { recursive: true });
  mkdirSync(path.join(repo, 'specs', '001-login'), { recursive: true });
  writeFileSync(path.join(repo, 'specs', '001-login', 'spec.md'), '# Login\n');
  process.env.ACC_HOME = path.join(root, 'acc-home');
  process.env.HOME = path.join(root, 'home');
  initAcc(process.cwd());
  const db = openDatabase(path.join(process.env.ACC_HOME, 'acc.db'));
  db.$sqlite
    .prepare(
      "INSERT INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES ('app', ?, NULL, 'local', 'hybrid', '2026-11-01T00:00:00Z')"
    )
    .run(repo);
  closeDatabase(db);
  return { home: process.env.ACC_HOME, repo };
}

afterEach(() => {
  if (saved.acc === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = saved.acc;
  if (saved.home === undefined) delete process.env.HOME;
  else process.env.HOME = saved.home;
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('Spec Kit defaults', () => {
  it('lists the six core steps on, then stores a change', async () => {
    setup();
    const flow = createFlowServices();
    const before = (await flow.defaults()).rows;
    expect(before.map((row) => row.step)).toEqual(['specify', 'clarify', 'plan', 'tasks', 'implement', 'converge']);
    expect(before.every((row) => row.enabled && !row.stored)).toBe(true);
    expect(await flow.setDefault('clarify', false)).toEqual({ ok: true, message: 'clarify is off by default' });
    const clarify = (await flow.defaults()).rows.find((row) => row.step === 'clarify');
    expect(clarify).toEqual({ step: 'clarify', enabled: false, stored: true });
  });

  it('refuses a step that is not one of the six', async () => {
    setup();
    expect((await createFlowServices().setDefault('deploy', true)).ok).toBe(false);
  });
});

describe('spec flow', () => {
  it('reads the flow of a spec folder and nothing for an unknown one', async () => {
    setup();
    const flow = createFlowServices();
    const page = await flow.specFlow('app', '001-login');
    expect(page?.flow.rows.filter((row) => row.kind === 'core').map((row) => row.key)).toEqual([
      'specify',
      'clarify',
      'plan',
      'tasks',
      'implement',
      'converge',
    ]);
    expect(page?.flow.feature?.name).toBe('Login');
    expect(page?.context).toContain('Workspace: app. Spec Kit feature: 001-login');
    expect(page?.agents).toEqual(['kiro', 'cursor', 'claude', 'codex', 'hermes']);
    expect(await flow.specFlow('app', '002-missing')).toBeNull();
    expect(await flow.specFlow('other', '001-login')).toBeNull();
  });

  it('stores a switch for one spec, shows it as an override, and resets it', async () => {
    setup();
    const flow = createFlowServices();
    const base = { workspaceId: 'app', featureId: '001-login', nodeKey: 'clarify' };
    expect(await flow.setNodeSwitch({ ...base, enabled: false })).toEqual({ ok: true, message: 'Off for this spec' });
    const off = (await flow.specFlow('app', '001-login'))?.flow.rows.find((row) => row.key === 'clarify');
    expect(off).toMatchObject({ enabled: false, source: 'override', hasOverride: true });
    expect(await flow.resetNodeSwitch(base)).toEqual({ ok: true, message: 'Back to the default' });
    const back = (await flow.specFlow('app', '001-login'))?.flow.rows.find((row) => row.key === 'clarify');
    expect(back).toMatchObject({ enabled: true, hasOverride: false });
  });

  it('follows a changed default until the spec has its own choice', async () => {
    setup();
    const flow = createFlowServices();
    await flow.setDefault('plan', false);
    const row = () => flow.specFlow('app', '001-login').then((page) => page?.flow.rows.find((item) => item.key === 'plan'));
    expect(await row()).toMatchObject({ enabled: false, source: 'default' });
    await flow.setNodeSwitch({ workspaceId: 'app', featureId: '001-login', nodeKey: 'plan', enabled: true });
    expect(await row()).toMatchObject({ enabled: true, source: 'override' });
  });

  it('refuses an unknown workspace, an unknown step and a gate-less key', async () => {
    setup();
    const flow = createFlowServices();
    expect(await flow.setNodeSwitch({ workspaceId: 'nope', featureId: '001-login', nodeKey: 'plan', enabled: true })).toEqual({
      ok: false,
      message: 'Unknown workspace',
    });
    expect(await flow.setNodeSwitch({ workspaceId: 'app', featureId: '001-login', nodeKey: 'bogus', enabled: true })).toEqual({
      ok: false,
      message: 'Unknown step',
    });
    // The whole flow (empty key) has no switch, only an agent.
    expect((await flow.setNodeSwitch({ workspaceId: 'app', featureId: '001-login', nodeKey: '', enabled: true })).ok).toBe(false);
  });

  it('assigns an agent to the flow and to a step, and removes it again', async () => {
    setup();
    const flow = createFlowServices();
    const base = { workspaceId: 'app', featureId: '001-login' };
    expect(await flow.assignAgent({ ...base, nodeKey: '', agent: 'kiro' })).toEqual({ ok: true, message: 'Assigned to kiro' });
    expect(await flow.assignAgent({ ...base, nodeKey: 'plan', agent: 'codex' })).toEqual({ ok: true, message: 'Assigned to codex' });
    const page = await flow.specFlow('app', '001-login');
    expect(page?.flow.flowAssignment).toEqual({ agent: 'kiro', source: 'flow' });
    expect(page?.flow.rows.find((row) => row.key === 'plan')?.assigned).toEqual({ agent: 'codex', source: 'step' });
    expect(page?.flow.rows.find((row) => row.key === 'tasks')?.assigned).toEqual({ agent: 'kiro', source: 'flow' });
    expect(await flow.assignAgent({ ...base, nodeKey: 'plan', agent: null })).toEqual({ ok: true, message: 'Not assigned' });
    expect((await flow.assignAgent({ ...base, nodeKey: 'plan', agent: 'vim' })).ok).toBe(false);
  });
});

describe('Archify', () => {
  it('lists each workspace as not built, builds one with the injected runner and serves only cache files', async () => {
    const { home } = setup();
    const flow = createFlowServices({
      runner: (async () => ({ code: 1, stdout: '', stderr: 'no archify in tests' })) as unknown as ArchifyRunner,
    });
    const page = await flow.archify();
    expect(page.overview).toBeNull();
    expect(page.repos).toEqual([{ id: 'app', file: expect.stringMatching(/\.html$/), builtAt: null }]);
    expect(page.cacheDir).toBe(path.join(home, 'archify', 'repos'));
    expect((await flow.buildArchify('missing')).message).toBe('Unknown workspace');
    // A failing run is reported, not thrown.
    expect((await flow.buildArchify('app')).ok).toBe(false);
    // Only a plain .html name of the cache is read: a path or another extension is not.
    expect(await flow.archifyFile('../acc.db')).toBeNull();
    expect(await flow.archifyFile('overview.html')).toBeNull();
    mkdirSync(page.cacheDir, { recursive: true });
    writeFileSync(path.join(page.cacheDir, 'overview.html'), '<html>diagram</html>');
    expect(await flow.archifyFile('overview.html')).toBe('<html>diagram</html>');
    expect((await flow.archify()).overview?.file).toBe('overview.html');
  });
});
