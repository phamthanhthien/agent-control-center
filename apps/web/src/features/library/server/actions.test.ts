import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sharedAcpManager } from '@acc/acp';
import { initAcc } from '@acc/cli';
import { closeDatabase, ensureWorkspace, openDatabase } from '@acc/db';

const hostHeader = vi.hoisted(() => ({ value: '127.0.0.1:3456' as string | null }));
vi.mock('next/headers', () => ({ headers: async () => ({ get: (name: string) => (name === 'host' ? hostHeader.value : null) }) }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

import { assignSpecAgent, resetSpecNodeSwitch, setSpecNodeSwitch } from './actions';
import { readSpecFlowPage } from './speckit-flow';

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../../../../packages/acp/src/testing/fake-agent.mjs');
const saved = { home: process.env.ACC_HOME, kiro: process.env.ACC_ACP_KIRO };
let repo = '';

function write(file: string, text: string): void {
  mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
  writeFileSync(path.join(repo, file), text);
}

/** Every file under `.specify/` and `specs/` with its content hash, to prove a flow action does not write there. */
function snapshot(): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else out[`${path.relative(repo, full)}:${statSync(full).mtimeMs}`] = createHash('sha256').update(readFileSync(full)).digest('hex');
    }
  };
  for (const root of ['.specify', 'specs']) walk(path.join(repo, root));
  return out;
}

beforeEach(() => {
  hostHeader.value = '127.0.0.1:3456';
  process.env.ACC_HOME = realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-web-flow-')));
  process.env.ACC_ACP_KIRO = `${process.execPath} ${FAKE}`;
  initAcc(process.cwd());
  repo = path.join(realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-web-flow-repo-'))), 'app');
  mkdirSync(path.join(repo, '.git'), { recursive: true });
  writeFileSync(path.join(repo, '.git', 'HEAD'), 'ref: refs/heads/main\n');
  write('specs/001-login/spec.md', '# Feature Specification: Login\n');
  write('specs/001-login/plan.md', '# Plan\n');
  write('.specify/extensions.yml', 'hooks:\n  before_plan:\n    - { extension: git, command: speckit.git.commit, enabled: true, optional: true }\n');
  const db = openDatabase(path.join(process.env.ACC_HOME, 'acc.db'));
  ensureWorkspace(db, repo);
  closeDatabase(db);
});

afterEach(async () => {
  await sharedAcpManager().stopAll('test');
  if (saved.home === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = saved.home;
  if (saved.kiro === undefined) delete process.env.ACC_ACP_KIRO;
  else process.env.ACC_ACP_KIRO = saved.kiro;
});

const find = async (key: string) => (await readSpecFlowPage('app', '001-login'))?.flow.rows.find((row) => row.key === key);
const HOOK = 'hook:before:plan:git:speckit.git.commit';

describe('the spec screen data', () => {
  it('is null for a workspace or a spec that does not exist, and never reads outside specs/', async () => {
    expect(await readSpecFlowPage('nope', '001-login')).toBeNull();
    expect(await readSpecFlowPage('app', '999-missing')).toBeNull();
    expect(await readSpecFlowPage('app', '..')).toBeNull();
    expect(await readSpecFlowPage('app', '../.git')).toBeNull();
  });

  it('shows the six core steps and the hook around plan', async () => {
    const data = await readSpecFlowPage('app', '001-login');
    expect(data?.flow.rows.map((row) => row.key)).toEqual(['specify', 'clarify', HOOK, 'plan', 'tasks', 'implement', 'converge']);
    expect(data?.flow.feature).toMatchObject({ stage: 'plan', name: 'Login' });
  });
});

describe('spec switches and assignments', () => {
  it('turns a step off for this spec only, and "Use default" brings the default back', async () => {
    const before = snapshot();
    expect((await setSpecNodeSwitch({ workspaceId: 'app', featureId: '001-login', nodeKey: 'clarify', enabled: false })).ok).toBe(true);
    expect(await find('clarify')).toMatchObject({ enabled: false, source: 'override', hasOverride: true });
    expect(await find('plan')).toMatchObject({ enabled: true, source: 'implicit' });
    expect((await resetSpecNodeSwitch({ workspaceId: 'app', featureId: '001-login', nodeKey: 'clarify' })).ok).toBe(true);
    expect(await find('clarify')).toMatchObject({ enabled: true, source: 'implicit', hasOverride: false });
    expect(snapshot()).toEqual(before);
  });

  it('switches an extension hook the same way', async () => {
    await setSpecNodeSwitch({ workspaceId: 'app', featureId: '001-login', nodeKey: HOOK, enabled: false });
    expect(await find(HOOK)).toMatchObject({ enabled: false, specKitEnabled: true, source: 'override' });
  });

  it('keeps an assignment of the whole flow and of one step across reads, and a step wins over the flow', async () => {
    const before = snapshot();
    expect((await assignSpecAgent({ workspaceId: 'app', featureId: '001-login', nodeKey: '', agent: 'kiro' })).ok).toBe(true);
    expect((await assignSpecAgent({ workspaceId: 'app', featureId: '001-login', nodeKey: 'plan', agent: 'claude' })).ok).toBe(true);
    const data = await readSpecFlowPage('app', '001-login');
    expect(data?.flow.flowAssignment).toEqual({ agent: 'kiro', source: 'flow' });
    expect(data?.flow.rows.find((row) => row.key === 'plan')?.assigned).toEqual({ agent: 'claude', source: 'step' });
    expect(data?.flow.rows.find((row) => row.key === 'tasks')?.assigned).toEqual({ agent: 'kiro', source: 'flow' });
    await assignSpecAgent({ workspaceId: 'app', featureId: '001-login', nodeKey: 'plan', agent: null });
    expect((await find('plan'))?.assigned).toEqual({ agent: 'kiro', source: 'flow' });
    expect(snapshot()).toEqual(before);
  });

  it('offers hermes as a flow agent and marks the untested adapters', async () => {
    const data = await readSpecFlowPage('app', '001-login');
    expect(data?.agents).toEqual(['kiro', 'cursor', 'claude', 'codex', 'hermes']);
    expect(data?.untestedAgents).toEqual(expect.arrayContaining(['hermes', 'claude', 'codex']));
    expect(data?.untestedAgents).not.toContain('kiro');
    expect((await assignSpecAgent({ workspaceId: 'app', featureId: '001-login', nodeKey: 'plan', agent: 'hermes' })).ok).toBe(true);
    expect((await readSpecFlowPage('app', '001-login'))?.flow.rows.find((row) => row.key === 'plan')?.assigned).toEqual({ agent: 'hermes', source: 'step' });
    await assignSpecAgent({ workspaceId: 'app', featureId: '001-login', nodeKey: 'plan', agent: null });
  });

  it('refuses unknown workspaces, steps, agents and non-local requests', async () => {
    const base = { workspaceId: 'app', featureId: '001-login' };
    expect((await setSpecNodeSwitch({ ...base, workspaceId: 'nope', nodeKey: 'plan', enabled: false })).message).toBe('Unknown workspace');
    expect((await setSpecNodeSwitch({ ...base, nodeKey: 'review', enabled: false })).message).toBe('Unknown step');
    expect((await setSpecNodeSwitch({ ...base, nodeKey: '', enabled: false })).message).toBe('Unknown step');
    expect((await setSpecNodeSwitch({ ...base, featureId: '../x', nodeKey: 'plan', enabled: false })).message).toBe('The request is not valid');
    expect((await assignSpecAgent({ ...base, nodeKey: 'plan', agent: 'gemini' })).message).toBe('Unknown agent');
    hostHeader.value = 'evil.example.com';
    for (const result of [
      await setSpecNodeSwitch({ ...base, nodeKey: 'plan', enabled: false }),
      await resetSpecNodeSwitch({ ...base, nodeKey: 'plan' }),
      await assignSpecAgent({ ...base, nodeKey: 'plan', agent: 'kiro' }),
    ])
      expect(result).toMatchObject({ ok: false, message: expect.stringContaining('127.0.0.1') });
  });
});
