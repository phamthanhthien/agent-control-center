import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { handoffStdout, runHook } from '@acc/hooks-runtime';
import { closeDatabase, openDatabase, type AccDatabase } from '../client.js';
import { ingestContent, setContentState, writeContentRoots } from './content.js';
import {
  INTERRUPT_AFTER_MS,
  clearHandoffs,
  computeHandoffs,
  getHandoff,
  handoffSettings,
  handoffRoot,
  listHandoffs,
  renderHandoff,
  renderInject,
  resumeContext,
  saveNarrative,
  setHandoffSetting,
  type GitProbe,
} from './handoff.js';
import { ingestSpool } from './ingest.js';

const SENTINEL = 'ACC_SECRET_SENTINEL';
const FAKE_GH = `ghp_${'x'.repeat(36)}`;
const MINUTE = 60_000;

interface Fixture {
  home: string;
  repo: string;
  db: AccDatabase;
}

function fixture(id = 'app'): Fixture {
  const home = mkdtempSync(path.join(tmpdir(), 'acc-handoff-'));
  const repo = path.join(home, 'repo');
  mkdirSync(path.join(repo, '.git'), { recursive: true });
  writeFileSync(path.join(repo, '.git', 'HEAD'), 'ref: refs/heads/feature/update\n');
  const db = openDatabase(':memory:');
  db.$sqlite
    .prepare("INSERT INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES (?, ?, NULL, 'local', 'hybrid', '2026-11-01T00:00:00Z')")
    .run(id, repo);
  writeFileSync(path.join(home, 'telemetry.on'), '{"shell":"program+sub"}');
  writeContentRoots(db, home);
  return { home, repo, db };
}

async function hook(f: Fixture, target: string, native: string, payload: Record<string, unknown>): Promise<void> {
  await runHook([target, native], { ACC_HOME: f.home }, Readable.from([JSON.stringify(payload)]));
}

function ingest(f: Fixture): void {
  ingestSpool(f.db, { spoolDir: path.join(f.home, 'spool'), machineId: 'm1', autoPrune: false });
  ingestContent(f.db, { accHome: f.home, machineId: 'm1' });
}

const noGit: GitProbe = () => null;

async function kiroTurn(f: Fixture, options: { finish: boolean; session?: string }): Promise<void> {
  const base = { cwd: f.repo, session_id: options.session ?? 'k-1' };
  await hook(f, 'kiro', 'agentSpawn', { ...base, hook_event_name: 'agentSpawn' });
  await hook(f, 'kiro', 'userPromptSubmit', {
    ...base,
    hook_event_name: 'userPromptSubmit',
    prompt: `Add the export button to the orders page, token ${FAKE_GH} and password=${SENTINEL}`,
  });
  await hook(f, 'kiro', 'postToolUse', {
    ...base,
    hook_event_name: 'postToolUse',
    tool_name: 'write',
    tool_input: { command: 'strReplace', path: 'src/orders.ts', oldStr: 'a', newStr: `b\nsecret=${SENTINEL}` },
    tool_response: { items: [{ Text: 'ok' }] },
  });
  await hook(f, 'kiro', 'postToolUse', {
    ...base,
    hook_event_name: 'postToolUse',
    tool_name: 'shell',
    tool_input: { command: 'pnpm test' },
    tool_response: { items: [{ Json: { exit_status: 'exit status: 1', stdout: '', stderr: 'fail' } }] },
  });
  if (options.finish) await hook(f, 'kiro', 'stop', { ...base, hook_event_name: 'stop', assistant_response: 'done' });
}

function everyFile(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? everyFile(path.join(dir, entry.name)) : [path.join(dir, entry.name)]
  );
}

function expectNoSecret(f: Fixture): void {
  const rows = JSON.stringify(f.db.$sqlite.prepare('SELECT * FROM handoffs').all());
  expect(rows).not.toContain(SENTINEL);
  expect(rows).not.toContain(FAKE_GH);
  for (const file of everyFile(f.home)) {
    if (file.endsWith('.db')) continue;
    const raw = file.endsWith('.gz') ? gunzipSync(readFileSync(file)).toString('utf8') : readFileSync(file, 'utf8');
    if (!file.includes(`${path.sep}handoff`)) continue;
    expect(raw, file).not.toContain(SENTINEL);
    expect(raw, file).not.toContain(FAKE_GH);
  }
}

describe('computeHandoffs', () => {
  it('marks a turn that started and went quiet for 10 minutes as interrupted, with the last prompt and no secret', async () => {
    const f = fixture();
    await kiroTurn(f, { finish: false });
    ingest(f);
    const soon = Date.now() + 2 * MINUTE;
    computeHandoffs(f.db, { accHome: f.home, now: soon, git: noGit });
    expect(getHandoff(f.db, 'app', 'feature/update')?.status).toBe('running');

    const later = Date.now() + INTERRUPT_AFTER_MS + MINUTE;
    computeHandoffs(f.db, { accHome: f.home, now: later, git: noGit });
    const row = getHandoff(f.db, 'app', 'feature/update');
    expect(row?.status).toBe('interrupted');
    expect(row?.auto.interrupted?.prompt).toContain('Add the export button to the orders page');
    expect(row?.auto.files.map((file) => file.path)).toContain('src/orders.ts');
    expect(row?.auto.failedCommands.map((item) => item.command)).toEqual(['pnpm test']);
    expect(renderHandoff(row!)).toContain('pnpm test');
    const text = renderHandoff(row!);
    expect(text).toContain('bị ngắt giữa lượt');
    expect(text).toContain('## Prompt cuối');
    expect(text).toContain('## Mục tiêu');
    expect(text).not.toContain(SENTINEL);
    expectNoSecret(f);
    closeDatabase(f.db);
  });

  it('is done after a stop and keeps the interruption until a turn finishes', async () => {
    const f = fixture();
    await kiroTurn(f, { finish: true });
    ingest(f);
    computeHandoffs(f.db, { accHome: f.home, now: Date.now() + MINUTE, git: noGit });
    expect(getHandoff(f.db, 'app', 'feature/update')?.status).toBe('turn_done');
    closeDatabase(f.db);

    const g = fixture();
    await kiroTurn(g, { finish: false, session: 'old' });
    ingest(g);
    // The first session was cut off an hour ago.
    g.db.$sqlite.exec(
      "UPDATE agent_events SET ts = strftime('%Y-%m-%dT%H:%M:%fZ', ts, '-1 hour'); UPDATE agent_sessions SET started_at = strftime('%Y-%m-%dT%H:%M:%fZ', started_at, '-1 hour'), last_event_at = strftime('%Y-%m-%dT%H:%M:%fZ', last_event_at, '-1 hour')"
    );
    // A new session in the same thread starts a prompt but has not finished yet.
    await hook(g, 'kiro', 'userPromptSubmit', { cwd: g.repo, session_id: 'new', hook_event_name: 'userPromptSubmit', prompt: 'làm tiếp' });
    ingest(g);
    computeHandoffs(g.db, { accHome: g.home, now: Date.now() + MINUTE, git: noGit });
    const row = getHandoff(g.db, 'app', 'feature/update');
    expect(row?.status).toBe('running');
    expect(row?.auto.interrupted?.prompt).toContain('Add the export button');
    expect(renderHandoff(row!)).toContain('đang làm tiếp việc đã bị ngắt');
    await hook(g, 'kiro', 'stop', { cwd: g.repo, session_id: 'new', hook_event_name: 'stop', assistant_response: 'ok' });
    ingest(g);
    computeHandoffs(g.db, { accHome: g.home, now: Date.now() + MINUTE, git: noGit });
    expect(getHandoff(g.db, 'app', 'feature/update')?.auto.interrupted).toBeNull();
    closeDatabase(g.db);
  });

  it('treats a Cursor stop with status error as interrupted', async () => {
    const f = fixture();
    await hook(f, 'cursor', 'sessionStart', { session_id: 'c-1', workspace_roots: [f.repo] });
    await hook(f, 'cursor', 'beforeSubmitPrompt', { session_id: 'c-1', workspace_roots: [f.repo], prompt: 'fix the cart' });
    await hook(f, 'cursor', 'stop', { session_id: 'c-1', workspace_roots: [f.repo], status: 'error' });
    ingest(f);
    computeHandoffs(f.db, { accHome: f.home, now: Date.now() + MINUTE, git: noGit });
    const row = getHandoff(f.db, 'app', 'feature/update');
    expect(row).toMatchObject({ status: 'interrupted', lastTool: 'cursor' });
    expect(row?.auto.interrupted?.prompt).toBe('fix the cart');
    closeDatabase(f.db);
  });

  it('names every tool of a mixed Kiro IDE and CLI thread, who edited each file and who left changes uncommitted', async () => {
    const f = fixture();
    // The CLI edits src/a.ts, then the IDE (PascalCase hooks, sess_ id, no CLI marker in the env) edits src/b.ts.
    const cli = { cwd: f.repo, session_id: 'cli-1' };
    await hook(f, 'kiro', 'agentSpawn', { ...cli, hook_event_name: 'agentSpawn' });
    await hook(f, 'kiro', 'postToolUse', {
      ...cli,
      hook_event_name: 'postToolUse',
      tool_name: 'write',
      tool_input: { command: 'create', path: 'src/a.ts', content: 'a\n' },
      tool_response: { items: [{ Text: 'ok' }] },
    });
    const ide = { cwd: f.repo, session_id: 'sess_ide-1' };
    await new Promise((resolve) => setTimeout(resolve, 20));
    await hook(f, 'kiro', 'SessionStart', { ...ide, hook_event_name: 'SessionStart' });
    await hook(f, 'kiro', 'PostFileSave', { ...ide, hook_event_name: 'PostFileSave', file_path: path.join(f.repo, 'src', 'b.ts') });
    ingest(f);
    const sessions = f.db.$sqlite.prepare('SELECT native_id AS id, surface FROM agent_sessions ORDER BY started_at').all() as { id: string; surface: string }[];
    expect(sessions).toEqual([
      { id: 'cli-1', surface: 'cli' },
      { id: 'sess_ide-1', surface: 'ide' },
    ]);
    computeHandoffs(f.db, {
      accHome: f.home,
      now: Date.now() + MINUTE,
      git: () => ({ branch: 'feature/update', lastCommit: null, uncommitted: ['M src/b.ts', '?? src/a.ts', '?? notes.txt'], diffStat: null, files: [] }),
    });
    const row = getHandoff(f.db, 'app', 'feature/update')!;
    expect(row.auto.tools).toEqual(['Kiro IDE', 'Kiro CLI']);
    const a = row.auto.files.find((file) => file.path === 'src/a.ts');
    const b = row.auto.files.find((file) => file.path === 'src/b.ts');
    expect(a?.by).toBe('Kiro CLI');
    expect(b?.by).toBe('Kiro IDE');
    const text = renderHandoff(row);
    expect(text.split('\n')[0]).toContain('(Kiro IDE + Kiro CLI)');
    expect(text).toMatch(/- src\/b\.ts .*· Kiro IDE \(session \w+\)/);
    expect(text).toMatch(/- M src\/b\.ts · đang sửa dở bởi Kiro IDE \(session \w+\)/);
    expect(text).toMatch(/- \?\? src\/a\.ts · đang sửa dở bởi Kiro CLI/);
    // A file nobody edited through an agent has no owner.
    expect(text).toMatch(/- \?\? notes\.txt$/m);
    expect(renderInject(row)).toContain('Đang sửa dở: src/b.ts (Kiro IDE)');
    expect(Buffer.byteLength(renderInject(row))).toBeLessThanOrEqual(2048);
    closeDatabase(f.db);
  });

  it('lists only files edited after the last commit, and says so when nothing is pending', async () => {
    const f = fixture();
    await kiroTurn(f, { finish: true });
    ingest(f);
    const edited = Date.parse((f.db.$sqlite.prepare('SELECT MAX(last_at) AS at FROM agent_session_files').get() as { at: string }).at);
    const facts = (commitAt: number, uncommitted: string[]) => () => ({
      branch: 'feature/update',
      lastCommit: 'abc1234 feat: Add export',
      lastCommitAt: new Date(commitAt).toISOString(),
      uncommitted,
      diffStat: null,
      files: [{ path: 'already/committed.ts', added: 5, removed: 0 }],
    });
    // The edit is older than the commit: it is in history, and branch diff files are not listed either.
    computeHandoffs(f.db, { accHome: f.home, now: edited + MINUTE, git: facts(edited + 1000, []), force: true });
    let row = getHandoff(f.db, 'app', 'feature/update')!;
    expect(row.auto.files).toEqual([]);
    let text = renderHandoff(row);
    expect(text).toContain('không có thay đổi chưa commit');
    expect(text).toContain('Commit cuối: abc1234 feat: Add export');
    expect(text).not.toContain('src/orders.ts');
    expect(renderInject(row)).toContain('File đã đổi: không có thay đổi chưa commit (commit cuối: abc1234 feat: Add export)');
    // The failed `pnpm test` is older than the commit, but it belongs to the latest session, so it stays.
    expect(row.auto.failedCommands.map((item) => item.command)).toEqual(['pnpm test']);

    // Commit older than the edit: the file is pending. An uncommitted file nobody edited through an agent is added.
    computeHandoffs(f.db, { accHome: f.home, now: edited + MINUTE, git: facts(edited - 60_000, ['?? notes.txt']), force: true });
    row = getHandoff(f.db, 'app', 'feature/update')!;
    expect(row.auto.files.map((file) => file.path)).toEqual(['src/orders.ts', 'notes.txt']);
    text = renderHandoff(row);
    expect(text).not.toContain('không có thay đổi chưa commit');
    expect(text).not.toContain('already/committed.ts');
    closeDatabase(f.db);
  });

  it('drops failed commands of older sessions that predate the last commit', async () => {
    const f = fixture();
    await kiroTurn(f, { finish: true, session: 'old' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const base = { cwd: f.repo, session_id: 'new' };
    await hook(f, 'kiro', 'agentSpawn', { ...base, hook_event_name: 'agentSpawn' });
    await hook(f, 'kiro', 'stop', { ...base, hook_event_name: 'stop', assistant_response: 'ok' });
    ingest(f);
    const last = (f.db.$sqlite.prepare("SELECT MAX(ts) AS at FROM agent_events WHERE type = 'shell.exec'").get() as { at: string }).at;
    const git = (): ReturnType<GitProbe> => ({
      branch: 'feature/update',
      lastCommit: 'abc1234 fix: x',
      lastCommitAt: new Date(Date.parse(last) + 1000).toISOString(),
      uncommitted: [],
      diffStat: null,
      files: [],
    });
    computeHandoffs(f.db, { accHome: f.home, now: Date.now() + MINUTE, git, force: true });
    const row = getHandoff(f.db, 'app', 'feature/update')!;
    expect(row.auto.failedCommands).toEqual([]);
    expect(renderHandoff(row)).toContain('(không có)');
    closeDatabase(f.db);
  });

  it('records the real program of a failed chain, not cd', async () => {
    const f = fixture();
    const base = { cwd: f.repo, session_id: 'k-chain' };
    await hook(f, 'kiro', 'agentSpawn', { ...base, hook_event_name: 'agentSpawn' });
    await hook(f, 'kiro', 'postToolUse', {
      ...base,
      hook_event_name: 'postToolUse',
      tool_name: 'shell',
      tool_input: { command: 'cd repo && export A=1 && pnpm build' },
      tool_response: { items: [{ Json: { exit_status: 'exit status: 2', stdout: '', stderr: 'x' } }] },
    });
    ingest(f);
    computeHandoffs(f.db, { accHome: f.home, now: Date.now() + MINUTE, git: noGit });
    expect(getHandoff(f.db, 'app', 'feature/update')?.auto.failedCommands.map((item) => item.command)).toEqual(['pnpm build']);
    closeDatabase(f.db);
  });

  it('mirrors files privately and prints at most 2 KB for a session start', async () => {
    const f = fixture('admin-portal');
    setHandoffSetting(f.db, 'admin-portal', 'inject', 'on');
    await kiroTurn(f, { finish: false });
    ingest(f);
    const now = Date.now() + 30 * MINUTE;
    computeHandoffs(f.db, {
      accHome: f.home,
      now,
      git: () => ({ branch: 'feature/update', lastCommit: 'abc123 feat: x', uncommitted: [' M src/a.ts'], diffStat: ' 1 file changed', files: [] }),
    });
    const dir = path.join(handoffRoot(f.home), 'admin-portal');
    expect(readdirSync(dir).sort()).toEqual(['feature__update.inject.txt', 'feature__update.md']);
    // Windows does not report POSIX permission bits.
    if (process.platform !== 'win32') {
      for (const name of readdirSync(dir)) expect(statSync(path.join(dir, name)).mode & 0o777).toBe(0o600);
    }
    const roots = JSON.parse(readFileSync(path.join(f.home, 'handoff.json'), 'utf8')) as { roots: { root: string; id: string; inject: boolean }[] };
    expect(roots.roots).toEqual([{ root: f.repo, id: 'admin-portal', inject: true }]);

    for (const [target, native] of [
      ['kiro', 'agentSpawn'],
      ['kiro', 'SessionStart'],
      ['cursor', 'sessionStart'],
    ] as const) {
      const out = handoffStdout(target, native, f.home, f.repo, now, `${target}-${native}`);
      expect(out.length).toBeGreaterThan(0);
      expect(Buffer.byteLength(out)).toBeLessThanOrEqual(2048);
      expect(out).toContain('feature/update');
      expect(out).not.toContain(SENTINEL);
      expect(out).not.toContain(FAKE_GH);
    }
    expect(JSON.parse(handoffStdout('cursor', 'sessionStart', f.home, f.repo, now, 'c-fresh'))).toHaveProperty('additional_context');
    // sessionStart does not claim: beforeSubmitPrompt for the same id still injects (IDE order).
    const afterStart = handoffStdout('cursor', 'beforeSubmitPrompt', f.home, f.repo, now, 'c-fresh');
    expect(JSON.parse(afterStart)).toMatchObject({ continue: true });
    expect(JSON.parse(afterStart).additional_context).toContain('feature/update');
    const promptOut = handoffStdout('cursor', 'beforeSubmitPrompt', f.home, f.repo, now, 'c-prompt');
    expect(JSON.parse(promptOut)).toMatchObject({ continue: true });
    expect(JSON.parse(promptOut).additional_context).toContain('feature/update');
    expect(Buffer.byteLength(promptOut)).toBeLessThanOrEqual(4096);
    // Same conversation: second prompt inject is empty (caller falls back to {"continue":true}).
    expect(handoffStdout('cursor', 'beforeSubmitPrompt', f.home, f.repo, now, 'c-prompt')).toBe('');
    expect(handoffStdout('cursor', 'sessionStart', f.home, f.repo, now, 'c-prompt')).toBe('');
    // Older than seven days: nothing is printed.
    expect(handoffStdout('kiro', 'agentSpawn', f.home, f.repo, now + 8 * 86_400_000)).toBe('');
    // Other hook events print nothing.
    expect(handoffStdout('kiro', 'userPromptSubmit', f.home, f.repo, now)).toBe('');
    expect(handoffStdout('cursor', 'beforeSubmitPrompt', f.home, f.repo, now)).toBe('');
    expectNoSecret(f);
    closeDatabase(f.db);
  });

  it('keeps the inject text under 2 KB when the handoff is long', async () => {
    const f = fixture('admin-portal');
    setHandoffSetting(f.db, 'admin-portal', 'inject', 'on');
    await kiroTurn(f, { finish: true });
    ingest(f);
    computeHandoffs(f.db, { accHome: f.home, now: Date.now() + MINUTE, git: noGit });
    const long = 'x'.repeat(1900);
    saveNarrative(f.db, f.home, {
      workspaceId: 'admin-portal',
      branch: 'feature/update',
      narrative: { goal: long, done: long, decisions: long, next: long, notes: long },
    });
    const row = getHandoff(f.db, 'admin-portal', 'feature/update')!;
    expect(Buffer.byteLength(renderInject(row))).toBeLessThanOrEqual(2048 + 64);
    const out = handoffStdout('kiro', 'agentSpawn', f.home, f.repo, Date.now());
    expect(Buffer.byteLength(out)).toBeLessThanOrEqual(2048);
    expect(out).toContain('xxx');
    closeDatabase(f.db);
  });
});

describe('narrative and settings', () => {
  it('redacts what the agent saves and keeps sections it did not send', async () => {
    const f = fixture();
    await kiroTurn(f, { finish: true });
    ingest(f);
    computeHandoffs(f.db, { accHome: f.home, now: Date.now() + MINUTE, git: noGit });
    saveNarrative(f.db, f.home, {
      workspaceId: 'app',
      branch: 'feature/update',
      narrative: { goal: `Ship export, key ${FAKE_GH}`, next: `Write tests password=${SENTINEL}` },
      tool: 'kiro',
    });
    saveNarrative(f.db, f.home, { workspaceId: 'app', branch: 'feature/update', narrative: { done: 'Button added' } });
    const row = getHandoff(f.db, 'app', 'feature/update')!;
    expect(row.narrative).toMatchObject({ done: 'Button added' });
    expect(row.narrative?.goal).toContain('Ship export');
    expect(row.narrative?.next).toContain('Write tests');
    expectNoSecret(f);
    const result = resumeContext(f.db, f.home, { workspaceId: 'app', branch: 'feature/update' });
    expect(result.found).toBe(true);
    expect(result.handoff).toContain('Button added');
    expect(result.resumePrompt).toContain('xác nhận lại mục tiêu');
    // Three lines at the top: goal, last done, next step, with secrets redacted.
    const lines = (result.summary ?? '').split('\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toMatch(/^Mục tiêu: Ship export/);
    expect(lines[1]).toBe('Đã làm: Button added');
    expect(lines[2]).toMatch(/^Việc tiếp theo: Write tests/);
    expect(Object.keys(result)[1]).toBe('summary');
    expect(result.summary).not.toContain(SENTINEL);
    expect(result.summary).not.toContain(FAKE_GH);
    closeDatabase(f.db);
  });

  it('creates nothing and returns nothing for a workspace with handoff off', async () => {
    const f = fixture('admin-portal');
    await kiroTurn(f, { finish: true });
    ingest(f);
    computeHandoffs(f.db, { accHome: f.home, now: Date.now() + MINUTE, git: noGit });
    expect(listHandoffs(f.db)).toHaveLength(1);
    setHandoffSetting(f.db, 'admin-portal', 'enabled', 'off');
    computeHandoffs(f.db, { accHome: f.home, now: Date.now() + MINUTE, git: noGit });
    expect(listHandoffs(f.db)).toHaveLength(0);
    expect(existsSync(path.join(handoffRoot(f.home), 'admin-portal'))).toBe(false);
    expect(JSON.parse(readFileSync(path.join(f.home, 'handoff.json'), 'utf8'))).toEqual({ roots: [] });
    expect(resumeContext(f.db, f.home, { workspaceId: 'admin-portal', branch: 'feature/update' })).toMatchObject({ found: false });
    expect(saveNarrative(f.db, f.home, { workspaceId: 'admin-portal', branch: 'feature/update', narrative: { goal: 'x' } })).toBeNull();
    expect(handoffStdout('kiro', 'agentSpawn', f.home, f.repo, Date.now())).toBe('');
    expect(everyFile(handoffRoot(f.home))).toEqual([]);
    closeDatabase(f.db);
  });

  it('injects by default only when acc.config.yaml says defaults.inject: on, and a setting of its own wins', () => {
    const f = fixture();
    const root = mkdtempSync(path.join(tmpdir(), 'acc-inject-root-'));
    const config = (inject: string) =>
      writeFileSync(path.join(root, 'acc.config.yaml'), `schemaVersion: 1\nrulesVersion: 1.0.0\nowner: me\nsource: { type: local, path: . }\n${inject}\n`);
    vi.stubEnv('ACC_ROOT', root);
    try {
      config('');
      expect(handoffSettings(f.db, 'admin-portal')).toMatchObject({ enabled: true, inject: false });
      config('defaults: { inject: on }');
      expect(handoffSettings(f.db, 'admin-portal')).toMatchObject({ enabled: true, inject: true });
      setHandoffSetting(f.db, '*', 'inject', 'off');
      expect(handoffSettings(f.db, 'admin-portal').inject).toBe(false);
      setHandoffSetting(f.db, 'admin-portal', 'inject', 'on');
      expect(handoffSettings(f.db, 'admin-portal').inject).toBe(true);
      setHandoffSetting(f.db, '*', 'enabled', 'off');
      expect(handoffSettings(f.db, 'admin-portal')).toMatchObject({ enabled: false, inject: false });
    } finally {
      vi.unstubAllEnvs();
    }
    closeDatabase(f.db);
  });

  it('keeps only metadata when content is off: no prompt anywhere', async () => {
    const f = fixture();
    setContentState(f.db, 'app', 'off');
    writeContentRoots(f.db, f.home);
    await kiroTurn(f, { finish: false });
    ingest(f);
    computeHandoffs(f.db, { accHome: f.home, now: Date.now() + 30 * MINUTE, git: noGit });
    const row = getHandoff(f.db, 'app', 'feature/update')!;
    expect(row.status).toBe('interrupted');
    expect(row.auto.lastPrompt).toBeUndefined();
    expect(row.auto.firstPrompt).toBeUndefined();
    expect(renderHandoff(row)).not.toContain('export button');
    expect(row.auto.files.map((file) => file.path)).toContain('src/orders.ts');
    closeDatabase(f.db);
  });

  it('clear removes the rows and the files', async () => {
    const f = fixture();
    await kiroTurn(f, { finish: true });
    ingest(f);
    computeHandoffs(f.db, { accHome: f.home, now: Date.now() + MINUTE, git: noGit });
    expect(everyFile(handoffRoot(f.home)).length).toBeGreaterThan(0);
    expect(clearHandoffs(f.db, f.home, 'app', 'feature/update')).toBe(1);
    expect(listHandoffs(f.db)).toHaveLength(0);
    expect(everyFile(handoffRoot(f.home))).toEqual([]);
    closeDatabase(f.db);
  });
});
