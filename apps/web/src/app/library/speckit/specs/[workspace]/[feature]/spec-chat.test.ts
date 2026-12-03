import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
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

import { setAcpEnabled } from '@acc/cli';
import { startAgentSession } from '@/features/console/server/actions';
import { readAgentsPage } from '@/features/console/server/agents';
import { setSpecNodeSwitch } from '@/features/library/server/actions';
import { readSpecFlowPage } from '@/features/library/server/speckit-flow';

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../../../../../../../packages/acp/src/testing/fake-agent.mjs');
const saved = { home: process.env.ACC_HOME, kiro: process.env.ACC_ACP_KIRO };
let repo = '';

function write(file: string, text: string): void {
  mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
  writeFileSync(path.join(repo, file), text);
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

describe('chat from the spec screen', () => {
  it('says how to turn ACP on, and does not start anything, while it is off', async () => {
    const data = await readAgentsPage();
    expect(data.enabled).toBe(false);
    const result = await startAgentSession({ agent: 'kiro', workspaceId: 'app', prompt: 'x' });
    expect(result).toMatchObject({ ok: false, message: expect.stringMatching(/experimental\.acp/) });
  });

  it('starts a session in the spec workspace with the spec context as the first prompt', async () => {
    setAcpEnabled(true);
    await setSpecNodeSwitch({ workspaceId: 'app', featureId: '001-login', nodeKey: 'clarify', enabled: false });
    const flow = await readSpecFlowPage('app', '001-login');
    expect(flow?.context).toContain('- step: clarify - off; own choice for this spec');
    const started = await startAgentSession({ agent: 'kiro', workspaceId: 'app', prompt: `${flow?.context}\n\nWhere are we?` });
    expect(started.ok).toBe(true);
    const page = await readAgentsPage(started.sessionId);
    expect(page.sessions[0]).toMatchObject({ id: started.sessionId, workspace: 'app', agent: 'kiro' });
    expect(page.sessions[0]?.title).toContain('Context from Agent Control Center. Workspace: app. Spec Kit feature: 001-login');
  });
});
