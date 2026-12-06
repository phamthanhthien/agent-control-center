import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { runHook } from '@acc/hooks-runtime';
import { closeDatabase, openDatabase, type AccDatabase } from '../client.js';
import type { Runner } from '../memory/extract/llm.js';
import { setMemorySetting } from '../memory/settings.js';
import { ingestContent, setContentState, writeContentRoots } from './content.js';
import { computeHandoffs, getHandoff, setHandoffSetting, setHandoffSummarizeTool, handoffSettings, type GitProbe } from './handoff.js';
import { ingestSpool } from './ingest.js';
import { parseNarrative, summarizeHandoff } from './handoffSummarize.js';

const SENTINEL = 'ACC_SECRET_SENTINEL';
const FAKE_GH = `ghp_${'x'.repeat(36)}`;
const BRANCH = 'feature/update';
const noGit: GitProbe = () => null;

interface Fixture {
  home: string;
  repo: string;
  db: AccDatabase;
}

async function fixture(): Promise<Fixture> {
  const home = mkdtempSync(path.join(tmpdir(), 'acc-summarize-'));
  const repo = path.join(home, 'repo');
  mkdirSync(path.join(repo, '.git'), { recursive: true });
  writeFileSync(path.join(repo, '.git', 'HEAD'), `ref: refs/heads/${BRANCH}\n`);
  const db = openDatabase(':memory:');
  db.$sqlite
    .prepare(
      "INSERT INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES ('app', ?, NULL, 'local', 'hybrid', '2026-11-01T00:00:00Z')"
    )
    .run(repo);
  writeFileSync(path.join(home, 'telemetry.on'), '{"shell":"program+sub"}');
  writeContentRoots(db, home);
  const base = { cwd: repo, session_id: 'k-1' };
  const send = (native: string, payload: Record<string, unknown>) =>
    runHook(['kiro', native], { ACC_HOME: home }, Readable.from([JSON.stringify({ ...base, hook_event_name: native, ...payload })]));
  await send('agentSpawn', {});
  await send('userPromptSubmit', { prompt: `Add the export button to the orders page, token ${FAKE_GH} and password=${SENTINEL}` });
  await send('stop', { assistant_response: 'done' });
  ingestSpool(db, { spoolDir: path.join(home, 'spool'), machineId: 'm1', autoPrune: false });
  ingestContent(db, { accHome: home, machineId: 'm1' });
  computeHandoffs(db, { accHome: home, now: Date.now() + 60_000, git: noGit });
  return { home, repo, db };
}

const ANSWER = JSON.stringify({
  goal: `Ship the export button, key ${FAKE_GH}`,
  done: 'Button added to the orders page',
  decisions: '',
  next: `Write the tests, password=${SENTINEL}`,
});

function fakeRunner(chat: string | Error, login = true): { runner: Runner; calls: { command: string; args: string[] }[] } {
  const calls: { command: string; args: string[] }[] = [];
  const runner: Runner = (command, args) => {
    calls.push({ command, args });
    if (args[0] === 'whoami' || args[0] === 'status') return { status: login ? 0 : 1, stdout: login ? 'Logged in' : '', stderr: '' };
    if (chat instanceof Error) return { status: 1, stdout: '', stderr: chat.message };
    return { status: 0, stdout: chat, stderr: '' };
  };
  return { runner, calls };
}

const run = (f: Fixture, extra: Partial<Parameters<typeof summarizeHandoff>[1]> = {}) =>
  summarizeHandoff(f.db, { accHome: f.home, workspaceId: 'app', branch: BRANCH, ...extra });

describe('summarizeHandoff', () => {
  it('stores the narrative from the answer, redacted, and counts one handoff call', async () => {
    const f = await fixture();
    const fake = fakeRunner(`Here you go\n\`\`\`json\n${ANSWER}\n\`\`\``);
    const result = run(f, { runner: fake.runner });
    expect(result.status).toBe('ok');
    expect(result.tool).toBe('kiro');
    const row = getHandoff(f.db, 'app', BRANCH)!;
    expect(row.narrative).toMatchObject({ done: 'Button added to the orders page' });
    expect(JSON.stringify(row.narrative)).not.toContain(SENTINEL);
    expect(JSON.stringify(row.narrative)).not.toContain(FAKE_GH);
    // The excerpt that left for the tool is redacted too.
    const chat = fake.calls.find((call) => call.args[0] === 'chat')!;
    expect(chat.args.join(' ')).not.toContain(SENTINEL);
    expect(chat.args.join(' ')).toContain('export button');
    const runs = f.db.$sqlite.prepare("SELECT tool, method, status FROM memory_extract_runs WHERE method = 'handoff'").all();
    expect(runs).toEqual([{ tool: 'kiro', method: 'handoff', status: 'ok' }]);
    closeDatabase(f.db);
  });

  it('uses the tool of the setting, and --tool wins over it', async () => {
    const f = await fixture();
    setHandoffSummarizeTool(f.db, '*', 'cursor');
    expect(handoffSettings(f.db, 'app').summarizeTool).toBe('cursor');
    const first = fakeRunner(ANSWER);
    expect(run(f, { runner: first.runner }).tool).toBe('cursor');
    expect(first.calls.some((call) => call.command === 'cursor-agent')).toBe(true);
    const second = fakeRunner(ANSWER);
    expect(run(f, { runner: second.runner, tool: 'kiro' }).tool).toBe('kiro');
    closeDatabase(f.db);
  });

  it('keeps the automatic summary when the setting is off, content is off, or handoff is off', async () => {
    const f = await fixture();
    const fake = fakeRunner(ANSWER);
    setHandoffSummarizeTool(f.db, '*', 'off');
    expect(run(f, { runner: fake.runner }).status).toBe('disabled');
    setHandoffSummarizeTool(f.db, '*', 'inherit');
    setContentState(f.db, 'app', 'off');
    expect(run(f, { runner: fake.runner }).status).toBe('content-off');
    setContentState(f.db, 'app', 'on');
    setHandoffSetting(f.db, 'app', 'enabled', 'off');
    expect(run(f, { runner: fake.runner }).status).toBe('disabled');
    expect(fake.calls).toEqual([]);
    expect(getHandoff(f.db, 'app', BRANCH)?.narrative ?? null).toBeNull();
    closeDatabase(f.db);
  });

  it('falls back when the tool is missing, logged out, fails, or answers with no JSON', async () => {
    const f = await fixture();
    expect(run(f, { runner: fakeRunner(ANSWER, false).runner }).status).toBe('unavailable');
    expect(run(f, { runner: fakeRunner(new Error('boom')).runner }).status).toBe('error');
    expect(run(f, { runner: fakeRunner('I cannot do that').runner }).status).toBe('error');
    expect(getHandoff(f.db, 'app', BRANCH)?.narrative ?? null).toBeNull();
    closeDatabase(f.db);
  });

  it('stops at the daily LLM limit', async () => {
    const f = await fixture();
    setMemorySetting(f.db, 'app', 'daily_llm_limit', 1);
    const fake = fakeRunner(ANSWER);
    expect(run(f, { runner: fake.runner }).status).toBe('ok');
    expect(run(f, { runner: fake.runner }).status).toBe('limit');
    closeDatabase(f.db);
  });
});

describe('parseNarrative', () => {
  it('accepts lists, trailing commas and ignores unknown keys', () => {
    const parsed = parseNarrative('{"goal": "A", "done": ["x", "y"], "next": "B", "other": 1,}');
    expect(parsed.narrative).toEqual({ goal: 'A', done: 'x\ny', next: 'B' });
    expect(parseNarrative('{"goal": "", "done": ""}').error).toBeTruthy();
  });
});
