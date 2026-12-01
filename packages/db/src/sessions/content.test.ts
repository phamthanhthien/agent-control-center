import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { runHook } from '@acc/hooks-runtime';
import { closeDatabase, openDatabase, type AccDatabase } from '../client.js';
import {
  contentStateOf,
  contentSummary,
  editDiff,
  ingestContent,
  kiroTurnReply,
  lastAssistantText,
  pruneContent,
  purgeContent,
  readSessionContent,
  setContentState,
  writeContentRoots,
} from './content.js';
import { ingestSpool } from './ingest.js';
import { listSessions } from './sessions.js';

const SENTINEL = 'ACC_SECRET_SENTINEL';
const FAKE_GH = `ghp_${'x'.repeat(36)}`;

interface Fixture {
  home: string;
  repo: string;
  db: AccDatabase;
}

function fixture(): Fixture {
  const home = mkdtempSync(path.join(tmpdir(), 'acc-content-db-'));
  const repo = path.join(home, 'repo');
  mkdirSync(repo, { recursive: true });
  const db = openDatabase(':memory:');
  db.$sqlite
    .prepare(
      "INSERT INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES ('app', ?, NULL, 'local', 'hybrid', '2026-11-01T00:00:00Z')"
    )
    .run(repo);
  writeFileSync(path.join(home, 'telemetry.on'), '{"shell":"program+sub"}');
  writeContentRoots(db, home);
  return { home, repo, db };
}

async function hook(f: Fixture, target: string, native: string, payload: Record<string, unknown>): Promise<void> {
  await runHook([target, native], { ACC_HOME: f.home }, Readable.from([JSON.stringify(payload)]));
}

function ingest(f: Fixture, now = Date.now()) {
  const meta = ingestSpool(f.db, { spoolDir: path.join(f.home, 'spool'), machineId: 'm1', now, autoPrune: false });
  const content = ingestContent(f.db, { accHome: f.home, machineId: 'm1', now });
  return { meta, content };
}

function every(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? every(path.join(dir, entry.name)) : [path.join(dir, entry.name)]));
}

async function kiroSession(f: Fixture, session = 'k-1'): Promise<void> {
  const base = { cwd: f.repo, session_id: session };
  await hook(f, 'kiro', 'userPromptSubmit', { ...base, hook_event_name: 'userPromptSubmit', prompt: `Edit a.txt, token ${FAKE_GH}` });
  await hook(f, 'kiro', 'postToolUse', {
    ...base,
    hook_event_name: 'postToolUse',
    tool_name: 'read',
    tool_input: { operations: [{ path: 'a.txt' }] },
    tool_response: { items: [{ Text: 'hello' }] },
  });
  await hook(f, 'kiro', 'postToolUse', {
    ...base,
    hook_event_name: 'postToolUse',
    tool_name: 'write',
    tool_input: { command: 'strReplace', path: 'a.txt', oldStr: 'hello\nworld', newStr: `hi\nworld\nsecret=${SENTINEL}` },
    tool_response: { items: [{ Text: 'ok' }] },
  });
  await hook(f, 'kiro', 'postToolUse', {
    ...base,
    hook_event_name: 'postToolUse',
    tool_name: 'shell',
    tool_input: { command: 'cd /tmp && pnpm test && git status' },
    tool_response: { items: [{ Json: { exit_status: 'exit status: 0', stdout: 'ok', stderr: '' } }] },
  });
  await hook(f, 'kiro', 'stop', { ...base, hook_event_name: 'stop', assistant_response: `Done, used password=${SENTINEL}` });
}

describe('session content store', () => {
  it('stores prompt, reply, tool input/output and a diff, indexed in acc.db, and fixes the thin Kiro timeline', async () => {
    const f = fixture();
    await kiroSession(f);
    const { content } = ingest(f);
    expect(content).toMatchObject({ records: 5, sessions: 1, dropped: 0 });
    const [session] = await listSessions(f.db);
    expect(session).toMatchObject({ targetId: 'kiro', turns: 1, fileEdits: 1, toolCalls: 3 });
    const shell = f.db.$sqlite.prepare("SELECT meta_json FROM agent_events WHERE type = 'shell.exec' ORDER BY seq").all() as { meta_json: string }[];
    expect(shell.map((row) => JSON.parse(row.meta_json) as { program: string; sub?: string }).map((m) => [m.program, m.sub].filter(Boolean).join(' '))).toEqual(
      ['pnpm test']
    );
    const files = f.db.$sqlite.prepare('SELECT path, added, removed FROM agent_session_files').all();
    expect(files).toEqual([{ path: 'a.txt', added: 3, removed: 2 }]);

    const stored = readSessionContent(f.db, f.home, session!.id);
    expect(stored.map((item) => item.kind)).toEqual(['prompt', 'tool', 'tool', 'tool', 'reply']);
    expect(stored[0]?.text).toContain('Edit a.txt');
    expect(stored[4]?.text).toContain('Done, used password=[REDACTED');
    const write = stored.find((item) => item.tool === 'write');
    expect(write?.files?.[0]).toMatchObject({ path: 'a.txt', op: 'edit', added: 2, removed: 1 });
    expect(write?.files?.[0]?.diff).toMatch(/^diff --git a\/a.txt b\/a.txt\n--- a\/a.txt\n\+\+\+ b\/a.txt\n@@ /);
    expect(write?.eid).toBeTruthy();
    expect(stored.find((item) => item.tool === 'shell')?.command).toBe('cd /tmp && pnpm test && git status');

    // Layout: content/<yyyy-mm>/<session>/content.ndjson.gz, nothing secret inside, spool emptied.
    const onDisk = every(path.join(f.home, 'content'));
    expect(onDisk).toHaveLength(1);
    expect(path.relative(f.home, onDisk[0]!).split(path.sep).join('/')).toMatch(new RegExp(`^content/\\d{4}-\\d{2}/${session!.id}/content\\.ndjson\\.gz$`));
    const plain = gunzipSync(readFileSync(onDisk[0]!)).toString('utf8');
    expect(plain).not.toContain(SENTINEL);
    expect(plain).not.toContain(FAKE_GH);
    expect(every(path.join(f.home, 'content-spool'))).toEqual([]);
    for (const file of every(f.home)) {
      const raw = file.endsWith('.gz') ? gunzipSync(readFileSync(file)).toString('utf8') : readFileSync(file, 'utf8');
      expect(raw, file).not.toContain(SENTINEL);
      expect(raw, file).not.toContain(FAKE_GH);
    }
    const dbText =
      JSON.stringify(f.db.$sqlite.prepare('SELECT * FROM agent_events').all()) + JSON.stringify(f.db.$sqlite.prepare('SELECT * FROM agent_content').all());
    expect(dbText).not.toContain(SENTINEL);
    expect(dbText).not.toContain('Edit a.txt');
    expect(contentSummary(f.db, f.home)).toMatchObject({ sessions: 1, records: 5 });
    closeDatabase(f.db);
  });

  it('appends a gzip member per ingest run and reads both back', async () => {
    const f = fixture();
    await kiroSession(f);
    ingest(f);
    await hook(f, 'kiro', 'userPromptSubmit', { cwd: f.repo, session_id: 'k-1', hook_event_name: 'userPromptSubmit', prompt: 'second prompt' });
    await hook(f, 'kiro', 'stop', { cwd: f.repo, session_id: 'k-1', hook_event_name: 'stop', assistant_response: 'second reply' });
    ingest(f);
    const [session] = await listSessions(f.db);
    expect(session?.turns).toBe(2);
    const stored = readSessionContent(f.db, f.home, session!.id);
    expect(stored).toHaveLength(7);
    expect(stored.at(-1)?.text).toBe('second reply');
    const offsets = f.db.$sqlite.prepare('SELECT DISTINCT member_offset AS o FROM agent_content ORDER BY o').all() as { o: number }[];
    expect(offsets).toHaveLength(2);
    expect(offsets[0]?.o).toBe(0);
    closeDatabase(f.db);
  });

  it('records only metadata when content is off for the workspace', async () => {
    const f = fixture();
    expect(contentStateOf(f.db, 'app')).toBe('on');
    setContentState(f.db, 'app', 'off');
    expect(writeContentRoots(f.db, f.home)).toEqual([]);
    await kiroSession(f);
    const { content } = ingest(f);
    expect(content.records).toBe(0);
    expect(existsSync(path.join(f.home, 'content-spool'))).toBe(false);
    expect(existsSync(path.join(f.home, 'content'))).toBe(false);
    const [session] = await listSessions(f.db);
    expect(session).toMatchObject({ turns: 1, fileEdits: 1 });
    // A record that sat in the spool while the switch was flipped is dropped at ingest.
    setContentState(f.db, 'app', 'on');
    writeContentRoots(f.db, f.home);
    await hook(f, 'kiro', 'stop', { cwd: f.repo, session_id: 'k-1', hook_event_name: 'stop', assistant_response: 'late' });
    setContentState(f.db, 'app', 'off');
    expect(ingest(f).content).toMatchObject({ records: 0, dropped: 1 });
    closeDatabase(f.db);
  });

  it('purges by workspace or date and prunes after 30 days, keeping metadata', async () => {
    const f = fixture();
    await kiroSession(f, 'k-1');
    ingest(f);
    const [session] = await listSessions(f.db);
    expect(purgeContent(f.db, f.home, { workspaceId: 'other' })).toEqual({ sessions: 0, records: 0 });
    expect(pruneContent(f.db, f.home, { now: Date.now() + 29 * 86_400_000 })).toEqual({ sessions: 0, records: 0 });
    expect(pruneContent(f.db, f.home, { now: Date.now() + 31 * 86_400_000 })).toEqual({ sessions: 1, records: 5 });
    expect(readSessionContent(f.db, f.home, session!.id)).toEqual([]);
    expect(every(path.join(f.home, 'content'))).toEqual([]);
    expect(await listSessions(f.db)).toHaveLength(1);
    await kiroSession(f, 'k-2');
    ingest(f);
    expect(purgeContent(f.db, f.home, { before: new Date(Date.now() - 86_400_000).toISOString() }).sessions).toBe(0);
    expect(purgeContent(f.db, f.home, { workspaceId: 'app' }).sessions).toBe(1);
    closeDatabase(f.db);
  });
});

describe('diffs and transcripts', () => {
  it('builds git-style diffs for creates, edits, deletes and patches, and skips redacted files', () => {
    expect(editDiff({ path: 'n.ts', op: 'create', new: 'a\nb\n' })).toMatchObject({ added: 2, removed: 0 });
    expect(editDiff({ path: 'n.ts', op: 'create', new: 'a\nb\n' }).diff).toContain('--- /dev/null');
    expect(editDiff({ path: 'x.ts', op: 'edit', old: 'one', new: 'two' })).toMatchObject({ added: 1, removed: 1 });
    expect(editDiff({ path: 'x.ts', op: 'edit', patch: '@@\n ctx\n-old\n+new' })).toMatchObject({ added: 1, removed: 1 });
    expect(editDiff({ path: '.env', op: 'edit', redacted: true })).toEqual({ path: '.env', op: 'edit', added: 0, removed: 0, redacted: true });
    expect(editDiff({ path: 'k.ts', op: 'edit', old: 'a', new: `secret=${SENTINEL}` }).diff).not.toContain(SENTINEL);
  });

  it('reads the last assistant text of Claude Code and Codex transcripts', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'acc-tr-'));
    const claude = path.join(dir, 'claude.jsonl');
    writeFileSync(
      claude,
      [
        { type: 'user', message: { role: 'user', content: 'hi' } },
        { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'first' }] } },
        { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', name: 'Bash' }] } },
        { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'final answer' }] } },
      ]
        .map((line) => JSON.stringify(line))
        .join('\n')
    );
    expect(lastAssistantText(claude)).toBe('final answer');
    const codex = path.join(dir, 'codex.jsonl');
    writeFileSync(
      codex,
      `${JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'codex says' }] } })}\n{bad json\n`
    );
    expect(lastAssistantText(codex)).toBe('codex says');
    expect(lastAssistantText(path.join(dir, 'missing.jsonl'))).toBeUndefined();
  });

  it('reads the replies of one Kiro turn from messages.jsonl', () => {
    const kiroHome = mkdtempSync(path.join(tmpdir(), 'acc-kiro-'));
    const key = 'sess_11111111-2222-3333-4444-555555555555';
    const dir = path.join(kiroHome, 'sessions', 'abc123', key);
    mkdirSync(dir, { recursive: true });
    const at = (s: number) => new Date(Date.UTC(2026, 11, 1, 6, 0, s)).toISOString();
    const rows = [
      { timestamp: at(0), payload: { type: 'user', content: 'first' } },
      { timestamp: at(1), payload: { type: 'assistant', operationType: 'Say', content: 'old reply' } },
      { timestamp: at(10), payload: { type: 'user', content: 'second' } },
      { timestamp: at(11), payload: { type: 'assistant', operationType: 'Reasoning', content: 'thinking' } },
      { timestamp: at(12), payload: { type: 'assistant', operationType: 'Say', content: 'part one' } },
      { timestamp: at(13), payload: { type: 'tool_call', toolName: 'read' } },
      { timestamp: at(14), payload: { type: 'assistant', operationType: 'Say', content: 'part two' } },
      { timestamp: at(30), payload: { type: 'user', content: 'third' } },
      { timestamp: at(31), payload: { type: 'assistant', operationType: 'Say', content: 'later' } },
    ];
    writeFileSync(path.join(dir, 'messages.jsonl'), `${rows.map((r) => JSON.stringify(r)).join('\n')}\n{torn`);
    expect(kiroTurnReply(key, Date.parse(at(15)), kiroHome)).toBe('part one\n\npart two');
    expect(kiroTurnReply(key, Date.parse(at(2)), kiroHome)).toBe('old reply');
    expect(kiroTurnReply('sess_missing-0000-0000', Date.parse(at(15)), kiroHome)).toBeUndefined();
    expect(kiroTurnReply('../etc', Date.parse(at(15)), kiroHome)).toBeUndefined();
  });
  it('stores the transcript reply of a Claude Code Stop, redacted, without the transcript path', async () => {
    const f = fixture();
    const transcript = path.join(f.home, 'session.jsonl');
    writeFileSync(transcript, `${JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: `reply with ${FAKE_GH}` }] } })}\n`);
    await hook(f, 'claude-code', 'UserPromptSubmit', { session_id: 'c-1', cwd: f.repo, prompt_id: 'p1', prompt: 'do it' });
    await hook(f, 'claude-code', 'Stop', { session_id: 'c-1', cwd: f.repo, prompt_id: 'p1', transcript_path: transcript });
    ingest(f);
    const [session] = await listSessions(f.db);
    const stored = readSessionContent(f.db, f.home, session!.id);
    expect(stored.map((item) => [item.kind, item.text])).toEqual([
      ['prompt', 'do it'],
      ['reply', 'reply with [REDACTED:github-token]'],
    ]);
    expect(JSON.stringify(stored)).not.toContain(transcript);
    closeDatabase(f.db);
  });
});
