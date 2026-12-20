import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  closeDatabase,
  decideAcpPermission,
  evaluateWatchdog,
  listSessionAlerts,
  getSession,
  getSessionChangeContext,
  listAcpPermissions,
  listSessionEvents,
  openDatabase,
  readSessionContent,
  type AcpPermissionRow,
} from '@acc/db';
import { AcpHost, type HostOptions } from './host.js';
import { AcpManager } from './manager.js';

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'testing', 'fake-agent.mjs');
const hosts: AcpHost[] = [];
const homes: string[] = [];

function setup(extra: Partial<HostOptions> = {}, env: Record<string, string> = {}) {
  const home = realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-acp-host-')));
  homes.push(home);
  const cwd = path.join(home, 'repo');
  mkdirSync(cwd);
  const dbFile = path.join(home, 'acc.db');
  const options: HostOptions = {
    agent: 'kiro',
    cwd,
    workspaceId: 'repo',
    machineId: 'm1',
    accHome: home,
    dbFile,
    pollMs: 30,
    env: { ACC_ACP_KIRO: `${process.execPath} ${FAKE}`, ...env },
    ...extra,
  };
  return { home, cwd, dbFile, options };
}

async function start(options: HostOptions) {
  const host = await AcpHost.start(options);
  hosts.push(host);
  return host;
}

/** The test's own handle on the database, the way the web server or another process sees it. */
function peek<T>(dbFile: string, fn: (db: ReturnType<typeof openDatabase>) => T): T {
  const db = openDatabase(dbFile);
  try {
    return fn(db);
  } finally {
    // An async callback must finish first: use peekAsync for those.
    closeDatabase(db);
  }
}

async function peekAsync<T>(dbFile: string, fn: (db: ReturnType<typeof openDatabase>) => Promise<T>): Promise<T> {
  const db = openDatabase(dbFile);
  try {
    return await fn(db);
  } finally {
    closeDatabase(db);
  }
}

async function waitFor<T>(read: () => T | undefined | false, what: string, ms = 8000): Promise<T> {
  const until = Date.now() + ms;
  for (;;) {
    const value = read();
    if (value) return value;
    if (Date.now() > until) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 25));
  }
}

const pending = (dbFile: string): AcpPermissionRow | undefined => peek(dbFile, (db) => listAcpPermissions(db, { status: 'pending' })[0]);

afterEach(async () => {
  try {
    await Promise.all(hosts.splice(0).map((host) => host.stop('test')));
  } finally {
    // Windows can hold the child's working directory until the process exit event is delivered.
    await Promise.all(
      homes.splice(0).map(async (home) => {
        for (let attempt = 0; ; attempt++) {
          try {
            rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 30 });
            return;
          } catch (error) {
            if (process.platform !== 'win32' || (error as NodeJS.ErrnoException).code !== 'EBUSY' || attempt >= 5) throw error;
            await new Promise((resolve) => setTimeout(resolve, 100));
          }
        }
      })
    );
  }
});

describe('AcpHost permission flow', () => {
  it.each([
    ['tracked.txt', true],
    ['cache.log', false],
  ])('records tracked changes made by verify commands (%s)', async (file, dirty) => {
    const { cwd, dbFile, options } = setup({ policy: 'verify', commands: ['node'] }, { FAKE_RUN_WRITE: file });
    const git = (...args: string[]) => execFileSync('git', args, { cwd, stdio: 'pipe' });
    git('init', '-q');
    writeFileSync(path.join(cwd, '.gitignore'), 'cache.log\n');
    writeFileSync(path.join(cwd, 'tracked.txt'), 'tracked\n');
    writeFileSync(path.join(cwd, 'preexisting.txt'), 'original\n');
    git('add', '.');
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'Initial');
    writeFileSync(path.join(cwd, 'preexisting.txt'), 'changed before the turn\n');
    const host = await start(options);
    await host.prompt('run node --version');
    expect(readFileSync(path.join(cwd, file), 'utf8')).toContain('changed by command');
    await peekAsync(dbFile, async (db) => {
      const events = await listSessionEvents(db, host.sessionId);
      expect(events.filter((event) => event.type === 'scope.dirty')).toHaveLength(dirty ? 1 : 0);
      evaluateWatchdog(db);
      const alerts = listSessionAlerts(db, { open: true });
      expect(alerts).toHaveLength(dirty ? 1 : 0);
      if (dirty)
        expect(alerts[0]).toMatchObject({
          reason: 'drift.outside-scope',
          severity: 'critical',
          evidence: {
            pathCount: 1,
            pathHashes: [expect.stringMatching(/^[a-f0-9]{16}$/)],
          },
        });
      expect(JSON.stringify(alerts)).not.toContain(file);
    });
  });

  it('waits for a person, then writes the file when the card is allowed once', async () => {
    const { cwd, dbFile, options } = setup();
    const host = await start(options);
    expect(host.status).toBe('idle');
    const turn = host.prompt('write hello.txt');
    const card = await waitFor(() => pending(dbFile), 'a permission card');
    expect(card).toMatchObject({ title: 'Creating hello.txt', kind: 'edit', status: 'pending', detail: path.join(cwd, 'hello.txt') });
    expect(card.options.map((o) => o.kind)).toEqual(['allow_once', 'allow_always', 'reject_once']);
    await waitFor(() => host.status === 'waiting_permission', 'the waiting state');
    expect(existsSync(path.join(cwd, 'hello.txt'))).toBe(false);

    expect(host.decide(card.id, 'allow_once', 'web')).toBe(true);
    expect(await turn).toBe('end_turn');
    expect(readFileSync(path.join(cwd, 'hello.txt'), 'utf8')).toBe('hi');
    expect(host.status).toBe('idle');

    peek(dbFile, (db) => {
      expect(listAcpPermissions(db)[0]).toMatchObject({ status: 'allowed', decision: 'allow_once', decidedBy: 'web' });
    });
  });

  it('does not write the file when the card is rejected, and records the failed call', async () => {
    const { cwd, dbFile, options } = setup();
    const host = await start(options);
    const turn = host.prompt('write nope.txt');
    const card = await waitFor(() => pending(dbFile), 'a permission card');
    host.decide(card.id, 'reject', 'web');
    await turn;
    expect(existsSync(path.join(cwd, 'nope.txt'))).toBe(false);
    peek(dbFile, (db) => {
      expect(listAcpPermissions(db)[0]).toMatchObject({ status: 'rejected', decision: 'reject' });
      const types = db.$sqlite.prepare("SELECT type FROM agent_events WHERE type = 'tool.failed'").all();
      expect(types).toHaveLength(1);
    });
  });

  it('answers a second write without asking after "always in this session"', async () => {
    const { cwd, dbFile, options } = setup();
    const host = await start(options);
    const first = host.prompt('write a.txt');
    const card = await waitFor(() => pending(dbFile), 'the first card');
    host.decide(card.id, 'allow_session', 'web');
    await first;
    await host.prompt('write b.txt');
    expect(existsSync(path.join(cwd, 'a.txt'))).toBe(true);
    expect(existsSync(path.join(cwd, 'b.txt'))).toBe(true);
    peek(dbFile, (db) => {
      const rows = listAcpPermissions(db);
      expect(rows.map((r) => [r.decision, r.decidedBy])).toEqual([
        ['allow_session', 'web'],
        ['allow_once', 'session'],
      ]);
      expect(listAcpPermissions(db, { status: 'pending' })).toHaveLength(0);
    });
  });

  it('still asks for a write outside the folder after "always"', async () => {
    const { home, dbFile, options } = setup();
    const host = await start(options);
    const first = host.prompt('write a.txt');
    host.decide((await waitFor(() => pending(dbFile), 'card')).id, 'allow_session');
    await first;
    const outside = path.join(home, 'outside.txt');
    const turn = host.prompt(`outside ${outside}`);
    const card = await waitFor(() => pending(dbFile), 'a card for the outside write');
    expect(card.detail).toBe(outside);
    host.decide(card.id, 'reject');
    await turn;
    expect(existsSync(outside)).toBe(false);
  });

  it('allows a read inside the folder at once and records it as decided by the policy', async () => {
    const { cwd, dbFile, options } = setup();
    writeFileSync(path.join(cwd, 'src.txt'), 'source');
    const host = await start(options);
    // The turn ends without anyone answering: the policy did.
    expect(await host.prompt('read src.txt')).toBe('end_turn');
    peek(dbFile, (db) => {
      const rows = listAcpPermissions(db);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ kind: 'read', status: 'allowed', decidedBy: 'policy' });
      expect(listAcpPermissions(db, { status: 'pending' })).toHaveLength(0);
    });
  });

  it('asks for a read outside the folder', async () => {
    const { home, dbFile, options } = setup();
    writeFileSync(path.join(home, 'secret.txt'), 'secret');
    const host = await start(options);
    const turn = host.prompt('read ../secret.txt');
    const card = await waitFor(() => pending(dbFile), 'a card for the outside read');
    expect(card.kind).toBe('read');
    host.decide(card.id, 'reject');
    await turn;
  });

  it('asks for a command and shows the command on the card', async () => {
    const { dbFile, options } = setup();
    const host = await start(options);
    const turn = host.prompt('run echo hi');
    const card = await waitFor(() => pending(dbFile), 'a card');
    expect(card).toMatchObject({ kind: 'execute', detail: 'echo hi' });
    host.decide(card.id, 'allow_once');
    await turn;
  });

  it('takes an answer written to the database by another process, without being woken', async () => {
    const { dbFile, options } = setup();
    const host = await start(options);
    const turn = host.prompt('write far.txt');
    const card = await waitFor(() => pending(dbFile), 'a card');
    peek(dbFile, (db) => expect(decideAcpPermission(db, card.id, 'allow_once', 'web')).toBe(true));
    expect(await turn).toBe('end_turn');
  });

  it('lets the terminal answer first and ignores a later answer from the web', async () => {
    const { cwd, dbFile, options } = setup({ ask: async () => 'allow_once', decidedBy: 'cli' });
    const host = await start(options);
    await host.prompt('write tty.txt');
    expect(existsSync(path.join(cwd, 'tty.txt'))).toBe(true);
    peek(dbFile, (db) => {
      const card = listAcpPermissions(db)[0]!;
      expect(card).toMatchObject({ status: 'allowed', decidedBy: 'cli' });
      expect(decideAcpPermission(db, card.id, 'reject', 'web')).toBe(false);
    });
  });
});

describe('AcpHost session record', () => {
  it('shows up as an ACP session with the prompt, the tool call, the diff and the reply', async () => {
    const { home, cwd, dbFile, options } = setup();
    const host = await start(options);
    const turn = host.prompt('write hello.txt');
    host.decide((await waitFor(() => pending(dbFile), 'card')).id, 'allow_once');
    await turn;
    await peekAsync(dbFile, async (db) => {
      const session = await getSession(db, host.sessionId);
      expect(session).toMatchObject({
        source: 'acp',
        targetId: 'kiro',
        nativeId: host.agentSessionId,
        workspaceId: 'repo',
        turns: 1,
        toolCalls: 1,
        fileEdits: 1,
        originPath: cwd,
      });
      const types = (await listSessionEvents(db, host.sessionId)).map((e) => e.type);
      expect(types).toEqual(['session.start', 'turn.start', 'tool.call', 'file.edit', 'agent.reply', 'turn.stop']);
      const content = readSessionContent(db, home, host.sessionId);
      expect(content.find((c) => c.kind === 'reply')?.text).toBe('Created hello.txt');
      expect(content.find((c) => c.kind === 'edit')?.files?.[0]).toMatchObject({ path: 'hello.txt', op: 'create' });
    });
  });

  it('keeps one session across turns', async () => {
    const { dbFile, options } = setup();
    const host = await start(options);
    await host.prompt('hello');
    await host.prompt('again');
    peek(dbFile, (db) => {
      const count = db.$sqlite.prepare("SELECT COUNT(*) AS n FROM agent_sessions WHERE source = 'acp'").get() as { n: number };
      expect(count.n).toBe(1);
      expect((db.$sqlite.prepare('SELECT turns FROM agent_sessions').get() as { turns: number }).turns).toBe(2);
    });
  });

  it('passes the MCP servers it was given to session/new', async () => {
    const dump = path.join(mkdtempSync(path.join(tmpdir(), 'acc-acp-mcp-')), 'new.json');
    const mcp = [{ name: 'agent-control-center', command: '/usr/bin/node', args: ['/x/acc.js', 'mcp', 'serve', '--workspace', 'repo'], env: [] }];
    const { cwd, options } = setup({ mcpServers: mcp }, { FAKE_MCP_DUMP: dump });
    await start(options);
    const seen = JSON.parse(readFileSync(dump, 'utf8')) as { cwd: string; mcpServers: unknown[] };
    expect(seen.cwd).toBe(cwd);
    expect(seen.mcpServers).toEqual(mcp);
  });
});

describe('AcpHost client capabilities', () => {
  it('writes a file for the agent inside the folder and refuses one outside it', async () => {
    const { home, cwd, dbFile, options } = setup();
    const host = await start(options);
    await host.prompt('fswrite inside.txt');
    expect(readFileSync(path.join(cwd, 'inside.txt'), 'utf8')).toBe('via client');
    await host.prompt('fswrite ../escaped.txt');
    expect(existsSync(path.join(home, 'escaped.txt'))).toBe(false);
    peek(dbFile, (db) => {
      const text = readSessionContent(db, home, host.sessionId)
        .filter((c) => c.kind === 'reply')
        .map((c) => c.text);
      expect(text[0]).toBe('fs ok');
      expect(text[1]).toContain('fs refused');
      expect(text[1]).toContain('is outside the session folder');
    });
  });
});

describe('AcpHost stop and failure', () => {
  it('stops a running turn: cancels it, closes the open cards and marks the session ended', async () => {
    const { dbFile, options } = setup();
    const host = await start(options);
    const turn = host.prompt('write stuck.txt');
    await waitFor(() => pending(dbFile), 'a card');
    await host.stop('user');
    await turn.catch(() => undefined);
    expect(host.status).toBe('stopped');
    peek(dbFile, (db) => {
      expect(listAcpPermissions(db)[0]).toMatchObject({ status: 'cancelled', decidedBy: 'stop' });
      const row = db.$sqlite.prepare('SELECT status, ended_at, end_reason FROM agent_sessions').get() as {
        status: string;
        ended_at: string | null;
        end_reason: string;
      };
      expect(row).toMatchObject({ status: 'ended', end_reason: 'user' });
      expect(row.ended_at).not.toBeNull();
    });
  });

  it('cancels a turn on request and keeps the session open', async () => {
    const { options } = setup();
    const host = await start(options);
    const turn = host.prompt('sleep');
    await waitFor(() => host.status === 'running', 'running');
    await host.cancel();
    expect(await turn).toBe('cancelled');
    expect(host.status).toBe('idle');
    expect(await host.prompt('hello')).toBe('end_turn');
  });

  it('marks the session as an error when the agent process dies', async () => {
    const { dbFile, options } = setup();
    const host = await start(options);
    await host.prompt('crash').catch(() => undefined);
    await waitFor(() => host.status === 'error', 'the error state');
    peek(dbFile, (db) => {
      const row = db.$sqlite.prepare('SELECT status, end_reason FROM agent_sessions').get() as { status: string; end_reason: string };
      expect(row.status).toBe('error');
    });
    await expect(host.prompt('hello')).rejects.toThrow(/error/);
  });

  it('refuses a second prompt while one is running', async () => {
    const { options } = setup();
    const host = await start(options);
    const turn = host.prompt('sleep');
    await waitFor(() => host.status === 'running', 'running');
    await expect(host.prompt('more')).rejects.toThrow(/still working/);
    await host.cancel();
    await turn;
  });

  it('reports an agent that is not installed', async () => {
    const { options } = setup({}, { ACC_ACP_KIRO: '', PATH: '/nonexistent' });
    await expect(AcpHost.start({ ...options, env: { ...options.env, ACC_ACP_KIRO: '', PATH: '/nonexistent' } })).rejects.toThrow(/not installed/);
  });
});

describe('AcpHost resume (session/load)', () => {
  it('continues a session that ended with the server, without recording the replayed history', async () => {
    const { home, dbFile, options } = setup();
    const first = await start(options);
    await first.prompt('hello one');
    const id = first.sessionId;
    // What the manager does when the server shuts down: the end reason is `server-stop`.
    await first.stop('server-stop');
    const before = peek(dbFile, (db) => (db.$sqlite.prepare('SELECT COUNT(*) AS n FROM agent_events WHERE session_id = ?').get(id) as { n: number }).n);

    const dump = path.join(home, 'load.json');
    const second = await start({ ...options, env: { ...options.env, FAKE_MCP_DUMP: dump }, resume: { sessionId: id } });
    expect(second.sessionId).toBe(id);
    expect(JSON.parse(readFileSync(dump, 'utf8')).load).toMatchObject({ sessionId: first.agentSessionId });
    peek(dbFile, (db) => {
      const row = db.$sqlite.prepare('SELECT status, ended_at AS endedAt, end_reason AS endReason FROM agent_sessions WHERE id = ?').get(id) as {
        status: string;
        endedAt: string | null;
        endReason: string | null;
      };
      expect(row).toEqual({ status: 'idle', endedAt: null, endReason: null });
      // The replayed "replayed history" chunk was not recorded.
      expect((db.$sqlite.prepare('SELECT COUNT(*) AS n FROM agent_events WHERE session_id = ?').get(id) as { n: number }).n).toBe(before);
    });
    await second.prompt('hello two');
    peek(dbFile, (db) => {
      const turns = db.$sqlite.prepare("SELECT seq, meta_json AS meta FROM agent_events WHERE session_id = ? AND type = 'turn.start' ORDER BY seq").all(id) as {
        seq: number;
        meta: string;
      }[];
      expect(turns.map((t) => JSON.parse(t.meta).turn)).toEqual(['a1', 'a2']);
      const seqs = (db.$sqlite.prepare('SELECT seq FROM agent_events WHERE session_id = ? ORDER BY seq').all(id) as { seq: number }[]).map((r) => r.seq);
      expect(new Set(seqs).size).toBe(seqs.length);
      expect(db.$sqlite.prepare('SELECT COUNT(*) AS n FROM agent_sessions').get()).toEqual({ n: 1 });
    });
  });

  it('refuses a session that was stopped by the user, and an agent without loadSession', async () => {
    const { options } = setup();
    const first = await start(options);
    await first.stop('user');
    await expect(AcpHost.start({ ...options, resume: { sessionId: first.sessionId } })).rejects.toThrow(/cannot be resumed/);

    const other = setup();
    const a = await start(other.options);
    await a.stop('server-stop');
    await expect(AcpHost.start({ ...other.options, env: { ...other.options.env, FAKE_NO_LOAD: '1' }, resume: { sessionId: a.sessionId } })).rejects.toThrow(
      /does not support resuming/
    );
  });

  it('only one host can resume a session', async () => {
    const { options } = setup();
    const first = await start(options);
    await first.stop('server-stop');
    const second = await start({ ...options, resume: { sessionId: first.sessionId } });
    await expect(AcpHost.start({ ...options, resume: { sessionId: first.sessionId } })).rejects.toThrow(/cannot be resumed/);
    await second.stop('test');
  });
});

describe('AcpHost with the hermes agent', () => {
  it('starts it from ACC_ACP_HERMES, records the hermes target and resumes through session/load', async () => {
    const { dbFile, options } = setup({ agent: 'hermes' }, { ACC_ACP_HERMES: `${process.execPath} ${FAKE}` });
    const first = await start(options);
    await first.prompt('hello hermes');
    const id = first.sessionId;
    expect(peek(dbFile, (db) => (db.$sqlite.prepare('SELECT target_id AS target FROM agent_sessions WHERE id = ?').get(id) as { target: string }).target)).toBe(
      'hermes'
    );
    await first.stop('server-stop');
    const second = await start({ ...options, resume: { sessionId: id } });
    expect(second.sessionId).toBe(id);
    expect(second.agentSessionId).toBe(first.agentSessionId);
    await second.stop('test');
  });

  it('adds how to set Hermes up when it fails to open a session', async () => {
    const { options } = setup({ agent: 'hermes' }, { ACC_ACP_HERMES: `${process.execPath} ${FAKE}`, FAKE_NO_NEW: '1' });
    await expect(AcpHost.start(options)).rejects.toThrow(/hermes acp --setup/);
  });
});

describe('AcpManager', () => {
  it('lists, stops and stops all sessions', async () => {
    const manager = new AcpManager();
    const one = setup();
    const two = setup();
    const a = await manager.start(one.options);
    const b = await manager.start(two.options);
    expect(
      manager
        .list()
        .map((s) => s.id)
        .sort()
    ).toEqual([a.sessionId, b.sessionId].sort());
    expect(await manager.stop(a.sessionId)).toBe(true);
    expect(await manager.stop('missing')).toBe(false);
    await manager.stopAll();
    expect(a.status).toBe('stopped');
    expect(b.status).toBe('stopped');
    expect(manager.list()).toEqual([]);
  });
});

/** process.env without the git identity and config vars of the calling shell, so only the repo's own config counts. */
const gitEnv = (): NodeJS.ProcessEnv =>
  Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_(AUTHOR_|COMMITTER_|CONFIG_COUNT$|CONFIG_KEY_|CONFIG_VALUE_)/.test(key)));

describe('AcpHost start record for the Changes panel', () => {
  it('remembers HEAD and the files that were already changed', async () => {
    const { cwd, dbFile, options } = setup();
    const git = (...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', env: gitEnv() }).trim();
    git('init', '-q', '-b', 'main');
    git('config', 'user.name', 't');
    git('config', 'user.email', 't@t');
    writeFileSync(path.join(cwd, 'old.txt'), 'one\n');
    git('add', '.');
    git('commit', '-q', '-m', 'chore: Init');
    writeFileSync(path.join(cwd, 'old.txt'), 'two\n');
    const host = await start(options);
    const context = peek(dbFile, (db) => getSessionChangeContext(db, host.sessionId));
    expect(context).toMatchObject({ cwd, startSha: git('rev-parse', 'HEAD'), startDirty: ['old.txt'], worktreePath: null });
  });

  it('starts fine in a folder that is not a git repository', async () => {
    const { dbFile, options } = setup();
    const host = await start(options);
    expect(peek(dbFile, (db) => getSessionChangeContext(db, host.sessionId))).toMatchObject({ startSha: null, startDirty: null });
  });
});

describe('AcpHost live reply', () => {
  it('shows streaming chunks promptly and stores the complete final reply', async () => {
    const log = path.join(mkdtempSync(path.join(tmpdir(), 'acc-acp-stream-')), 'chunks.log');
    const { options, dbFile } = setup({}, { FAKE_STREAM_LOG: log });
    const host = await start(options);
    const seen = new Map<number, number>();
    // Leave a polling window after the 250 ms write throttle before the next chunk.
    const turn = host.prompt('stream 8 500');
    const until = Date.now() + 8000;
    let done = false;
    void turn.then(() => (done = true));
    // One handle for the whole poll, so opening the database does not add delay under load.
    await peekAsync(dbFile, async (db) => {
      while (!done && Date.now() < until) {
        const events = await listSessionEvents(db, host.sessionId);
        const open = events.filter((e) => e.type === 'agent.reply').map((e) => JSON.parse(e.metaJson ?? '{}') as { partial?: string });
        const text = open.at(-1)?.partial ?? '';
        for (const m of text.matchAll(/c(\d+) /g)) if (!seen.has(Number(m[1]))) seen.set(Number(m[1]), Date.now());
        await new Promise((r) => setTimeout(r, 20));
      }
    });
    await turn;
    const sent = new Map(
      readFileSync(log, 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line) as { i: number; at: number })
        .map((x) => [x.i, x.at] as const)
    );
    const lag = [...sent].map(([i, at]) => (seen.get(i) ?? Number.POSITIVE_INFINITY) - at);
    console.log(`reply chunk lag to database, ms: ${lag.join(', ')}`);
    expect(lag).toHaveLength(8);
    // Allow for process and database polling delays under full-suite CI load. The mapper tests cover its 250 ms throttle.
    expect(Math.max(...lag)).toBeLessThan(1500);
    // The final text is stored once, complete.
    const content = peek(dbFile, (db) => readSessionContent(db, options.accHome!, host.sessionId, {}));
    expect(content.filter((c) => c.kind === 'reply').map((c) => c.text)).toEqual(['c1 c2 c3 c4 c5 c6 c7 c8 ']);
  });
});
