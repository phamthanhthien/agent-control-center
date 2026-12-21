import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AcpManager } from '@acc/acp';
import { createAcpPermission, closeDatabase, openDatabase, readSessionEventsPage } from '@acc/db';
import { initAcc, setAcpEnabled } from '../commands/engine.js';
import { aggregateState, createDashboardAcp, createModelCache, nestSessions, readableStartError, shortPath, workspaceName } from './dashboard-acp.js';

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../acp/src/testing/fake-agent.mjs');

const saved = process.env.ACC_HOME;

beforeEach(() => {
  process.env.ACC_HOME = realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-dash-acp-')));
});

afterEach(() => {
  const home = process.env.ACC_HOME!;
  process.env.ACC_HOME = saved;
  rmSync(home, { recursive: true, force: true, maxRetries: 5 });
});

/** Turn `experimental.acp` on or off in the test home. */
function setAcp(on: boolean) {
  initAcc(process.cwd());
  setAcpEnabled(on);
}

describe('dashboard ACP helpers', () => {
  it('shortens paths under the home folder', () => {
    expect(shortPath('/Users/me/acc', '/Users/me')).toBe('~/acc');
    expect(shortPath('C:\\Users\\Me\\acc', 'c:\\users\\me')).toBe('~/acc');
    expect(shortPath('/srv/acc', '/Users/me')).toBe('/srv/acc');
    expect(shortPath('/Users/me', '/Users/me')).toBe('~');
  });

  it('maps an old workspace id to a registered one by folder name', () => {
    const known = [{ id: 'acc', path: '/code/agent-control-center' }];
    expect(workspaceName('acc', known)).toBe('acc');
    expect(workspaceName('agent-control-center', known)).toBe('acc');
    expect(workspaceName('gone', known)).toBe('gone');
  });

  it('puts children under their parent, oldest first, and keeps orphans', () => {
    const rows = [
      { id: 'b', parentId: null, startedAt: '2' },
      { id: 'a', parentId: null, startedAt: '1' },
      { id: 'a2', parentId: 'a', startedAt: '4' },
      { id: 'a1', parentId: 'a', startedAt: '3' },
      { id: 'x', parentId: 'missing', startedAt: '5' },
    ];
    expect(nestSessions(rows).map((r) => r.id)).toEqual(['b', 'a', 'a1', 'a2', 'x']);
  });

  it('names known start failures in plain words', () => {
    expect(readableStartError(new Error('UNIQUE constraint failed: agent_sessions.id'))).toMatch(/already recorded/);
    expect(readableStartError(new Error('database is locked'))).toMatch(/busy/);
    expect(readableStartError('')).toBe('Could not start the session');
  });

  it('folds agent states: a card beats working, working beats ready', () => {
    expect(aggregateState(['idle', 'waiting_permission'], false, 'idle')).toBe('waiting_permission');
    expect(aggregateState(['idle'], true, 'idle')).toBe('running');
    expect(aggregateState([], false, 'starting')).toBe('starting');
  });

  it('caches model probes, shares a probe in flight and keeps the old answer when a refresh fails', async () => {
    let now = 1000;
    const probe = vi.fn(async () => ['m1', 'm1', 'm2']);
    const cache = createModelCache({ probe, now: () => now, ttlMs: 100 });
    const [a, b] = await Promise.all([cache.get('codex'), cache.get('codex')]);
    expect(a).toEqual({ models: ['m1', 'm2'], at: 1000, failed: false });
    expect(b).toBe(a);
    expect(probe).toHaveBeenCalledTimes(1);
    now = 1050;
    await cache.get('codex');
    expect(probe).toHaveBeenCalledTimes(1);
    probe.mockRejectedValueOnce(new Error('timeout'));
    expect((await cache.get('codex', { refresh: true })).models).toEqual(['m1', 'm2']);
    probe.mockRejectedValueOnce(new Error('timeout'));
    expect(await cache.get('kiro')).toEqual({ models: [], at: 0, failed: true });
  });
});

describe('dashboard ACP services', () => {
  const services = (enabledTargets: string[] = ['claude-code']) =>
    createDashboardAcp({
      manager: new AcpManager(),
      enabledTargets: () => enabledTargets,
      ensureBroker: () => undefined,
      models: createModelCache({ probe: async () => ['x'] }),
    });

  it('answer with ACP off without touching the host', async () => {
    setAcp(false);
    const acp = services();
    expect(acp.enabled()).toBe(false);
    expect(await acp.page()).toMatchObject({ enabled: false, agents: [], sessions: [] });
    expect(acp.state('s1')).toBeNull();
    expect(acp.approvals()).toEqual({ enabled: false, count: 0, items: [] });
    expect(await acp.models('claude', false)).toEqual({ models: [], at: 0, failed: true });
    expect((await acp.start({ agent: 'claude', workspaceId: 'acc:global' })).ok).toBe(false);
    expect((await acp.resume('s1')).ok).toBe(false);
  });

  it('refuses agents that are switched off and sessions this process does not host', async () => {
    setAcp(true);
    const acp = services(['kiro']);
    expect(await acp.start({ agent: 'claude', workspaceId: 'acc:global' })).toEqual({ ok: false, message: expect.stringMatching(/switched off/) });
    expect((await acp.prompt({ sessionId: 's1', text: 'hi' })).message).toMatch(/does not run that session/);
    expect((await acp.cancel('s1')).ok).toBe(false);
    expect((await acp.stop('s1')).ok).toBe(false);
    expect(await acp.answer('p1', 'allow_once')).toEqual({ ok: false, message: 'That request no longer exists' });
    expect(acp.liveHosts()).toBe(0);
    await acp.shutdown();
  });

  it('answers a gateway card without an ACP chat', async () => {
    setAcp(true);
    const acp = services(['kiro']);
    const db = openDatabase(path.join(process.env.ACC_HOME!, 'acc.db'));
    try {
      const id = createAcpPermission(db, {
        sessionId: 'gateway:external',
        title: 'big/write (write)',
        kind: 'gateway',
        detail: '{}',
        toolCallId: 'call',
        options: [],
      });
      expect(acp.approvals().items[0]?.gateway).toMatchObject({ id, detail: '{}', kind: 'gateway' });
      expect((await acp.answer(id, 'allow_once')).ok).toBe(true);
      expect(acp.approvals().count).toBe(0);
    } finally {
      closeDatabase(db);
      await acp.shutdown();
    }
  });

  it('lists the switched-on agents and the off ones apart, and offers models only for an agent that is on', async () => {
    setAcp(true);
    const acp = services(['kiro']);
    const page = await acp.page();
    expect(page.enabled).toBe(true);
    expect(page.agents.map((a) => a.id)).toEqual(['kiro']);
    expect(page.offAgents.every((a) => a.off && a.id !== 'kiro')).toBe(true);
    expect(await acp.models('kiro', false)).toMatchObject({ models: ['x'], failed: false });
    expect((await acp.models('claude', false)).failed).toBe(true);
  });

  it('runs a Global session end to end: start with a prompt, answer its card, stream its rows, stop it', async () => {
    setAcp(true);
    const before = process.env.ACC_ACP_KIRO;
    process.env.ACC_ACP_KIRO = `${process.execPath} ${FAKE}`;
    const manager = new AcpManager();
    const acp = createDashboardAcp({ manager, enabledTargets: () => ['kiro'], ensureBroker: () => undefined });
    try {
      const started = await acp.start({ agent: 'kiro', workspaceId: 'acc:global', prompt: 'write made.txt' });
      expect(started, started.message).toMatchObject({ ok: true, sessionId: expect.any(String) });
      const id = started.sessionId!;
      expect(acp.liveHosts()).toBe(1);
      // The fake agent asks before it writes: the card shows in the state and in the approvals.
      await vi.waitFor(() => expect(acp.state(id)?.permissions.some((c) => c.status === 'pending')).toBe(true), { timeout: 20_000 });
      expect(acp.approvals().count).toBe(1);
      const card = acp.state(id)!.permissions.find((c) => c.status === 'pending')!;
      expect(await acp.answer(card.id, 'allow_once')).toEqual({ ok: true, message: 'Allowed once' });
      await vi.waitFor(() => expect(acp.state(id)?.hostState).toBe('idle'), { timeout: 20_000 });
      expect(existsSync(path.join(process.env.ACC_HOME!, 'scratch', 'made.txt'))).toBe(true);
      const page = await acp.page();
      expect(page.sessions.find((s) => s.id === id)).toMatchObject({ workspace: 'acc:global', hosted: true });
      // The rows the stream pushes: the turn with its prompt.
      const db = openDatabase(path.join(process.env.ACC_HOME!, 'acc.db'));
      try {
        const rows = (await readSessionEventsPage(db, process.env.ACC_HOME!, id, 0)).rows;
        expect(rows.some((r) => r.turn?.type === 'turn.start')).toBe(true);
        expect(rows.some((r) => r.turn?.type === 'turn.stop')).toBe(true);
      } finally {
        closeDatabase(db);
      }
      expect(await acp.prompt({ sessionId: id, text: 'read made.txt' })).toMatchObject({ ok: true, agent: 'kiro' });
      await vi.waitFor(() => expect(acp.state(id)?.hostState).toBe('idle'), { timeout: 20_000 });
      expect(await acp.stop(id)).toEqual({ ok: true, message: 'Session stopped' });
      expect(acp.liveHosts()).toBe(0);
      expect(acp.state(id)?.hosted).toBe(false);
    } finally {
      await manager.stopAll('test');
      if (before === undefined) delete process.env.ACC_ACP_KIRO;
      else process.env.ACC_ACP_KIRO = before;
    }
  });
});
