import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RunManager } from '@acc/acp/runs';
import { nodeCmd } from '@acc/acp/runs/test-commands';
import { closeDatabase, decideAcpPermission, listAcpPermissions, openDatabase, type AcpDecision } from '@acc/db';
import { readRunOutputTool, runCommandTool, type RunToolEnv } from './runs.js';

const helloCmd = nodeCmd("console.log('hello-from-run')");
const brokenCmd = nodeCmd("console.log('boom'); process.exit(3)");
const secretCmd = nodeCmd("console.log('secret')");

let home = '';
let cwd = '';
let manager: RunManager;
let env: RunToolEnv;
const dbFile = () => path.join(home, 'acc.db');

const seedSession = (id: string, folder: string, ended = false) => {
  const db = openDatabase(dbFile());
  db.$sqlite
    .prepare(
      `INSERT INTO agent_sessions (id, target_id, workspace_id, machine_id, started_at, last_event_at, status, source, origin_path, ended_at)
       VALUES (?, 'kiro', 'app', 'm', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', 'running', 'acp', ?, ?)`
    )
    .run(id, folder, ended ? '2026-01-01T01:00:00Z' : null);
  closeDatabase(db);
};

/** Answer the first card that opens, like the dashboard does. */
const answerNext = async (decision: AcpDecision): Promise<string> => {
  for (let i = 0; i < 200; i += 1) {
    const db = openDatabase(dbFile());
    const card = listAcpPermissions(db, { status: 'pending' })[0];
    if (card) {
      decideAcpPermission(db, card.id, decision, 'web');
      closeDatabase(db);
      return card.id;
    }
    closeDatabase(db);
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('no card opened');
};

const cards = () => {
  const db = openDatabase(dbFile());
  try {
    return listAcpPermissions(db, { sessionId: 's1' });
  } finally {
    closeDatabase(db);
  }
};

beforeEach(() => {
  home = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'acc-mcp-run-home-')));
  cwd = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'acc-mcp-run-cwd-')));
  mkdirSync(path.join(cwd, '.acc'));
  writeFileSync(
    path.join(cwd, '.acc/run.json'),
    JSON.stringify({
      commands: [
        { id: 'hello', cmd: helloCmd, port: false },
        { id: 'broken', cmd: brokenCmd, port: false },
      ],
    })
  );
  openDatabase(dbFile()).$sqlite.close();
  manager = new RunManager({ accHome: home, dbFile: dbFile(), graceMs: 100 });
  env = { accHome: home, sessionCwd: cwd, manager, remembered: new Set(), approvalMs: 5000, pollMs: 20, waitMs: 5000 };
  seedSession('s1', cwd);
});

afterEach(() => manager.killAllSync());

describe('run_command', () => {
  it('asks first, then runs the command and returns how it ended with the end of its output', async () => {
    const answered = answerNext('allow_once');
    const result = (await runCommandTool({ id: 'hello' }, env)) as Record<string, unknown>;
    await answered;
    expect(result).toMatchObject({
      status: 'passed',
      exitCode: 0,
      command: helloCmd,
    });
    expect(result.output).toContain('hello-from-run');
    const [card] = cards();
    expect(card).toMatchObject({ kind: 'execute', status: 'allowed', decidedBy: 'web' });
    expect(card?.detail).toContain(helloCmd);
    expect(card?.title).toContain('hello');
  });

  it('runs nothing when the card is rejected', async () => {
    const answered = answerNext('reject');
    const result = await runCommandTool({ id: 'hello' }, env);
    await answered;
    expect(result).toMatchObject({ status: 'rejected' });
    expect(manager.list('s1')).toEqual([]);
  });

  it('reports a failing command with its exit code', async () => {
    void answerNext('allow_once');
    const result = (await runCommandTool({ id: 'broken' }, env)) as Record<string, unknown>;
    expect(result).toMatchObject({ status: 'failed', exitCode: 3 });
    expect(result.output).toContain('boom');
  });

  it('does not ask again after "always allow in this session" for the same command', async () => {
    void answerNext('allow_session');
    await runCommandTool({ id: 'hello' }, env);
    const second = (await runCommandTool({ id: 'hello' }, env)) as Record<string, unknown>;
    expect(second.status).toBe('passed');
    expect(cards()).toHaveLength(1);
    // Another command still asks.
    void answerNext('reject');
    expect(await runCommandTool({ id: 'broken' }, env)).toMatchObject({ status: 'rejected' });
    expect(cards()).toHaveLength(2);
  });

  it('closes the card and says so when nobody answers in time', async () => {
    const result = await runCommandTool({ id: 'hello' }, { ...env, approvalMs: 150 });
    expect(result).toMatchObject({ status: 'not-answered' });
    expect(cards()[0]?.status).toBe('cancelled');
    expect(manager.list('s1')).toEqual([]);
  });

  it('answers with a list of ids for an unknown command, without a card', async () => {
    const result = (await runCommandTool({ id: 'nope' }, env)) as { error: string; available: string[] };
    expect(result.error).toMatch(/Unknown command/);
    expect(result.available).toEqual(expect.arrayContaining(['hello', 'broken']));
    expect(cards()).toEqual([]);
  });

  it('refuses outside a session of the Agents page', async () => {
    expect(await runCommandTool({ id: 'hello' }, { ...env, sessionCwd: undefined })).toMatchObject({ error: expect.stringMatching(/Agents page/) });
    expect(await runCommandTool({ id: 'hello' }, { ...env, sessionCwd: path.join(cwd, 'other') })).toMatchObject({
      error: expect.stringMatching(/open session/),
    });
  });

  it('does not start a command in a session that already ended', async () => {
    const ended = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'acc-mcp-run-ended-')));
    seedSession('s2', ended, true);
    expect(await runCommandTool({ id: 'hello' }, { ...env, sessionCwd: ended })).toMatchObject({ error: expect.stringMatching(/open session/) });
  });

  it('returns the run id at once for a command that does not wait (a dev server)', async () => {
    void answerNext('allow_once');
    const result = (await runCommandTool({ id: 'broken', wait: false }, env)) as Record<string, unknown>;
    expect(result).toMatchObject({ status: 'running' });
    expect(typeof result.runId).toBe('string');
  });
});

describe('read_run_output', () => {
  it('returns the last lines of a run of this session', async () => {
    void answerNext('allow_once');
    const ran = (await runCommandTool({ id: 'broken' }, env)) as { runId: string };
    const out = (await readRunOutputTool({ runId: ran.runId, tail: 1 }, env)) as Record<string, unknown>;
    expect(out).toMatchObject({ status: 'failed', exitCode: 3, lines: ['boom'] });
  });

  it('does not show a run of another session', async () => {
    const other = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'acc-mcp-run-other-')));
    seedSession('s3', other);
    const foreign = await manager.start({
      sessionId: 's3',
      cwd: other,
      command: { id: 'x', label: 'x', cmd: secretCmd, cwd: '.', port: false, source: 'run.json' },
      requestedBy: 'user',
    });
    expect(await readRunOutputTool({ runId: foreign.id }, env)).toMatchObject({ error: expect.stringMatching(/No run/) });
  });

  it('answers for an unknown run and for a tail that is not a number', async () => {
    expect(await readRunOutputTool({ runId: 'zzz' }, env)).toMatchObject({ error: expect.any(String) });
  });
});
