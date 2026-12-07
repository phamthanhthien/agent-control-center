import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { openDatabase, type AccDatabase } from '../client.js';
import { pruneContent, readSessionContent, setContentState } from '../sessions/content.js';
import { loadSlice } from '../memory/extract/slice.js';
import { pruneTelemetry } from '../sessions/prune.js';
import { parseCursorTimestamp } from './cursorCli.js';
import { classifyTool, unwrapShellOutput } from './write.js';
import { UNASSIGNED_WORKSPACE, extractImported, parseSince, runImport, type SourcePaths } from './index.js';

const NOW = Date.parse('2026-11-27T12:00:00Z');
const T0 = Date.parse('2026-10-01T08:00:00Z');
const FAKE_GH = `ghp_${'x'.repeat(36)}`;

interface Fixture {
  home: string;
  repo: string;
  db: AccDatabase;
  paths: SourcePaths;
}

function fixture(): Fixture {
  const home = mkdtempSync(path.join(tmpdir(), 'acc-import-test-'));
  const repo = path.join(home, 'repo');
  mkdirSync(repo, { recursive: true });
  const db = openDatabase(':memory:');
  db.$sqlite
    .prepare(
      "INSERT INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES ('app', ?, NULL, 'local', 'hybrid', '2026-11-01T00:00:00Z')"
    )
    .run(repo);
  const paths: SourcePaths = {
    kiroSessions: path.join(home, 'kiro-sessions'),
    kiroLegacySessions: path.join(home, 'kiro-legacy'),
    kiroCliDb: path.join(home, 'none.sqlite3'),
    cursorChats: path.join(home, 'cursor-chats'),
    cursorGlobalDb: path.join(home, 'cursor-global', 'state.vscdb'),
    cursorWorkspaceStorage: path.join(home, 'cursor-ws'),
    claudeProjects: path.join(home, 'claude-projects'),
    codexSessions: path.join(home, 'codex-sessions'),
    hermesHome: path.join(home, 'hermes-home'),
  };
  return { home, repo, db, paths };
}

function run(f: Fixture, extra: Partial<Parameters<typeof runImport>[0]> = {}) {
  return runImport({ db: f.db, accHome: path.join(f.home, 'acc'), machineId: 'm1', paths: f.paths, now: NOW, ...extra });
}

/* ---------------------------------------------------------------- kiro-cli */

function kiroCliSession(f: Fixture, id: string, cwd: string, prompts: string[]): void {
  const dir = path.join(f.paths.kiroSessions, 'cli');
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    path.join(dir, `${id}.json`),
    JSON.stringify({
      session_id: id,
      cwd,
      created_at: new Date(T0).toISOString(),
      updated_at: new Date(T0 + 600_000).toISOString(),
      title: 'T',
      session_state: { agent_name: 'kiro_default' },
    })
  );
  const lines: unknown[] = [];
  prompts.forEach((text, i) => {
    lines.push({
      version: 'v1',
      kind: 'Prompt',
      data: { message_id: `p${i}`, content: [{ kind: 'text', data: text }], meta: { timestamp: Math.floor(T0 / 1000) + i * 60 } },
    });
    lines.push({
      version: 'v1',
      kind: 'AssistantMessage',
      data: {
        message_id: `a${i}`,
        content: [
          { kind: 'thinking', data: { text: '' } },
          { kind: 'text', data: `answer ${i}` },
          { kind: 'toolUse', data: { toolUseId: `u${i}`, name: 'shell', input: { command: i === 0 ? 'pnpm test' : 'pnpm build' } } },
          { kind: 'toolUse', data: { toolUseId: `w${i}`, name: 'write', input: { path: path.join(cwd, 'src', `f${i}.ts`), text: 'a\nb\n' } } },
        ],
      },
    });
    lines.push({
      version: 'v1',
      kind: 'ToolResults',
      data: {
        message_id: `r${i}`,
        content: [
          {
            kind: 'toolResult',
            data: {
              toolUseId: `u${i}`,
              content: [{ kind: 'text', data: i === 0 ? 'exit status: 1\nerror TS2322: nope' : 'exit status: 0' }],
              status: 'success',
            },
          },
          { kind: 'toolResult', data: { toolUseId: `w${i}`, content: [{ kind: 'text', data: 'ok' }], status: 'success' } },
        ],
      },
    });
  });
  writeFileSync(path.join(dir, `${id}.jsonl`), lines.map((line) => JSON.stringify(line)).join('\n'));
}

describe('import: kiro-cli', () => {
  it('stores turns, events, content and per-file counts, and is idempotent', () => {
    const f = fixture();
    kiroCliSession(f, 'kc-1', path.join(f.repo, 'apps', 'web'), ['first question', 'second', 'third']);
    const first = run(f, { sources: ['kiro'] });
    expect(first.imported).toBe(1);
    expect(first.byWorkspace).toEqual({ app: 1 });
    const row = f.db.$sqlite.prepare('SELECT * FROM agent_sessions').get() as Record<string, unknown>;
    expect(row).toMatchObject({
      target_id: 'kiro',
      surface: 'cli',
      source: 'import',
      native_id: 'kc-1',
      workspace_id: 'app',
      turns: 3,
      status: 'ended',
      file_edits: 3,
      tool_calls: 6,
      title: 'T',
    });
    expect(row.tool_failures).toBe(1);
    expect(row.imported_at).toBe(new Date(NOW).toISOString());
    const types = (f.db.$sqlite.prepare('SELECT type, COUNT(*) AS n FROM agent_events GROUP BY type').all() as { type: string; n: number }[]).reduce<
      Record<string, number>
    >((acc, item) => ({ ...acc, [item.type]: item.n }), {});
    expect(types).toMatchObject({ 'turn.start': 3, 'turn.stop': 3, 'shell.exec': 3, 'file.edit': 3, 'session.start': 1, 'session.end': 1 });
    const files = f.db.$sqlite.prepare('SELECT path, added FROM agent_session_files ORDER BY path').all() as { path: string; added: number }[];
    expect(files.map((item) => item.path)).toEqual(['apps/web/src/f0.ts', 'apps/web/src/f1.ts', 'apps/web/src/f2.ts']);
    const content = readSessionContent(f.db, path.join(f.home, 'acc'), String(row.id));
    expect(content.filter((item) => item.kind === 'prompt').map((item) => item.text)).toEqual(['first question', 'second', 'third']);
    const shell = content.find((item) => item.kind === 'shell');
    expect(shell).toMatchObject({ command: 'pnpm test', ok: false });
    expect(content.some((item) => item.kind === 'edit' && item.files?.[0]?.added === 2)).toBe(true);

    const second = run(f, { sources: ['kiro'] });
    expect(second.imported).toBe(0);
    expect(second.alreadyImported).toBe(1);
    expect((f.db.$sqlite.prepare('SELECT COUNT(*) AS n FROM agent_sessions').get() as { n: number }).n).toBe(1);
  });

  it('keeps unknown folders unassigned with their path, skips temp folders and conversations without a prompt', () => {
    const f = fixture();
    kiroCliSession(f, 'kc-out', '/Users/someone/elsewhere/project', ['a', 'b', 'c']);
    kiroCliSession(f, 'kc-tmp', '/private/var/folders/x/T/acc-memory-llm-abc', ['a']);
    kiroCliSession(f, 'kc-none', f.repo, []);
    const report = run(f, { sources: ['kiro'] });
    expect(report.imported).toBe(1);
    expect(report.unassigned).toBe(1);
    expect(report.byWorkspace).toEqual({ [UNASSIGNED_WORKSPACE]: 1 });
    expect(report.unassignedFolders).toEqual({ '/Users/someone/elsewhere/project': 1 });
    expect(report.sources.kiro?.skipped).toMatchObject({ 'temporary folder': 1, 'no prompt': 1 });
    const row = f.db.$sqlite.prepare('SELECT workspace_id, origin_path FROM agent_sessions').get() as { workspace_id: string; origin_path: string };
    expect(row).toEqual({ workspace_id: UNASSIGNED_WORKSPACE, origin_path: '/Users/someone/elsewhere/project' });
  });

  it('leaves a conversation the hooks already captured, by id or by overlapping time in the same workspace', () => {
    const f = fixture();
    kiroCliSession(f, 'kc-hook', f.repo, ['a', 'b', 'c']);
    kiroCliSession(f, 'kc-overlap', f.repo, ['a', 'b', 'c']);
    const insert = f.db.$sqlite.prepare(
      "INSERT INTO agent_sessions (id, target_id, native_id, surface, workspace_id, machine_id, started_at, last_event_at, status) VALUES (?, 'kiro', ?, 'cli', 'app', 'm1', ?, ?, 'ended')"
    );
    insert.run('H1', 'kc-hook', '2026-09-01T00:00:00Z', '2026-09-01T00:10:00Z');
    insert.run('H2', 'live-id', new Date(T0 + 60_000).toISOString(), new Date(T0 + 120_000).toISOString());
    const report = run(f, { sources: ['kiro'] });
    expect(report.imported).toBe(0);
    expect(report.duplicatesOfHooks).toBe(2);
  });

  it('writes nothing in a dry run, and skips a conversation that is still running or older than --since', () => {
    const f = fixture();
    kiroCliSession(f, 'kc-1', f.repo, ['a', 'b', 'c']);
    const dry = run(f, { sources: ['kiro'], dryRun: true });
    expect(dry.imported).toBe(1);
    expect((f.db.$sqlite.prepare('SELECT COUNT(*) AS n FROM agent_sessions').get() as { n: number }).n).toBe(0);
    expect(run(f, { sources: ['kiro'], since: T0 + 3_600_000 }).sources.kiro?.skipped).toEqual({ 'before --since': 1 });
    expect(run(f, { sources: ['kiro'], now: T0 + 700_000 }).sources.kiro?.skipped).toEqual({ 'still running': 1 });
  });

  it('redacts secrets and cuts <private> blocks before storing', () => {
    const f = fixture();
    kiroCliSession(f, 'kc-secret', f.repo, [`use ${FAKE_GH} and <private>my diary</private> please`, 'b', 'c']);
    run(f, { sources: ['kiro'] });
    const id = (f.db.$sqlite.prepare('SELECT id FROM agent_sessions').get() as { id: string }).id;
    const text = JSON.stringify(readSessionContent(f.db, path.join(f.home, 'acc'), id));
    expect(text).not.toContain(FAKE_GH);
    expect(text).not.toContain('my diary');
    expect(text).toContain('REDACTED');
  });

  it('stores no content for a workspace whose content is off, and keeps the metadata', () => {
    const f = fixture();
    setContentState(f.db, 'app', 'off');
    kiroCliSession(f, 'kc-1', f.repo, ['a', 'b', 'c']);
    run(f, { sources: ['kiro'] });
    expect((f.db.$sqlite.prepare('SELECT COUNT(*) AS n FROM agent_content').get() as { n: number }).n).toBe(0);
    expect((f.db.$sqlite.prepare('SELECT turns FROM agent_sessions').get() as { turns: number }).turns).toBe(3);
  });
});

/* ---------------------------------------------------------------- retention and extraction */

describe('import: retention and memory extraction', () => {
  it('counts retention from the import, not from the old last event', () => {
    const f = fixture();
    kiroCliSession(f, 'kc-1', f.repo, ['a', 'b', 'c']);
    run(f, { sources: ['kiro'] });
    const home = path.join(f.home, 'acc');
    // 57 days after the conversation, the day of the import: nothing is old yet.
    expect(pruneTelemetry(f.db, { now: NOW }).sessions).toBe(0);
    expect(pruneContent(f.db, home, { now: NOW }).sessions).toBe(0);
    expect((f.db.$sqlite.prepare('SELECT COUNT(*) AS n FROM agent_events').get() as { n: number }).n).toBeGreaterThan(0);
    // 181 days after the import it goes with the rest.
    expect(pruneContent(f.db, home, { now: NOW + 31 * 86_400_000 }).sessions).toBe(1);
    expect(pruneTelemetry(f.db, { now: NOW + 181 * 86_400_000 }).sessions).toBe(1);
  });

  it('reads an imported session through the same slice as a hooked one and extracts without a network call', () => {
    const f = fixture();
    kiroCliSession(f, 'kc-1', f.repo, ['fix the build', 'run the tests again', 'ship it']);
    run(f, { sources: ['kiro'] });
    const id = (f.db.$sqlite.prepare('SELECT id FROM agent_sessions').get() as { id: string }).id;
    const slice = loadSlice(f.db, id, { accHome: path.join(f.home, 'acc') });
    expect(slice?.actions.filter((action) => action.kind === 'prompt')).toHaveLength(3);
    expect(slice?.actions.some((action) => action.kind === 'shell' && action.key === 'pnpm test' && action.ok === false)).toBe(true);
    const result = extractImported(f.db, [id], { accHome: path.join(f.home, 'acc'), llm: 'off', now: NOW });
    expect(result.sessions).toBe(1);
    expect(result.llm.calls).toBe(0);
  });

  it('leaves unassigned sessions out of extraction', () => {
    const f = fixture();
    kiroCliSession(f, 'kc-out', '/Users/someone/elsewhere', ['a', 'b', 'c']);
    run(f, { sources: ['kiro'] });
    const id = (f.db.$sqlite.prepare('SELECT id FROM agent_sessions').get() as { id: string }).id;
    const result = extractImported(f.db, [id], { accHome: path.join(f.home, 'acc'), llm: 'off', now: NOW });
    expect(result).toMatchObject({ sessions: 0, skipped: 1 });
  });
});

/* ---------------------------------------------------------------- kiro ide */

describe('import: Kiro IDE', () => {
  it('reads messages.jsonl: prompts, replies and tool calls with results', () => {
    const f = fixture();
    const dir = path.join(f.paths.kiroSessions, 'hash1', 'sess_1');
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      path.join(dir, 'session.json'),
      JSON.stringify({
        id: 'sess_1',
        title: 'IDE chat',
        agentMode: 'vibe',
        workspacePaths: [f.repo],
        createdAt: new Date(T0).toISOString(),
        lastModifiedAt: new Date(T0 + 900_000).toISOString(),
        modelId: 'auto',
      })
    );
    const at = (ms: number) => new Date(T0 + ms).toISOString();
    const lines = [
      { id: '1', timestamp: at(0), payload: { type: 'user', content: 'do it' } },
      { id: '2', timestamp: at(1000), payload: { type: 'assistant', operationType: 'Reasoning', content: 'thinking' } },
      { id: '3', timestamp: at(2000), payload: { type: 'assistant', operationType: 'Say', content: 'on it' } },
      {
        id: '4',
        timestamp: at(3000),
        payload: { type: 'tool_call', toolCallId: 't1', toolName: 'execute_bash', args: { command: 'git status', _meta: {} }, status: 'completed' },
      },
      { id: '5', timestamp: at(4000), payload: { type: 'tool_result', toolCallId: 't1', content: 'exit status: 0', success: true } },
      {
        id: '6',
        timestamp: at(5000),
        payload: {
          type: 'tool_call',
          toolCallId: 't2',
          toolName: 'str_replace',
          args: { path: path.join(f.repo, 'a.ts'), oldStr: 'x', newStr: 'y\nz' },
          status: 'failed',
        },
      },
      { id: '7', timestamp: at(6000), payload: { type: 'tool_result', toolCallId: 't2', content: 'no match', success: false } },
      { id: '8', timestamp: at(7000), payload: { type: 'user', content: 'again' } },
      { id: '9', timestamp: at(8000), payload: { type: 'user', content: 'third' } },
      { id: '10', timestamp: at(8500), payload: { type: 'session_metadata', key: 'contextUsage', value: {} } },
    ];
    writeFileSync(path.join(dir, 'messages.jsonl'), lines.map((line) => JSON.stringify(line)).join('\n'));
    const report = run(f, { sources: ['kiro-ide'] });
    expect(report.imported).toBe(1);
    const row = f.db.$sqlite.prepare('SELECT * FROM agent_sessions').get() as Record<string, unknown>;
    expect(row).toMatchObject({
      target_id: 'kiro',
      surface: 'ide',
      native_id: 'sess_1',
      workspace_id: 'app',
      turns: 3,
      model: 'auto',
      mode: 'vibe',
      tool_failures: 1,
    });
    expect((f.db.$sqlite.prepare("SELECT path FROM agent_events WHERE type = 'file.edit'").get() as { path: string }).path).toBe('a.ts');
  });
});

describe('import: older Kiro IDE chat', () => {
  it('reads workspace-sessions files, uses the file time, and leaves a session the IDE already migrated', () => {
    const f = fixture();
    const folder = path.join(f.paths.kiroLegacySessions, Buffer.from(f.repo).toString('base64url'));
    mkdirSync(folder, { recursive: true });
    const history = [
      {
        message: {
          role: 'user',
          content: [
            { type: 'text', text: 'line one' },
            { type: 'text', text: 'line two' },
            { type: 'imageUrl', imageUrl: { url: 'data:image/png;base64,AAAA' } },
          ],
        },
      },
      { message: { role: 'assistant', content: 'On it.' } },
      {
        message: {
          role: 'user',
          content: [
            { type: 'mention', text: '/x/y.md' },
            { type: 'text', text: 'again' },
          ],
        },
      },
      { message: { role: 'user', content: 'third' } },
    ];
    writeFileSync(
      path.join(folder, '11111111-1111-1111-1111-111111111111.json'),
      JSON.stringify({ sessionId: '11111111-1111-1111-1111-111111111111', title: 'Old', workspaceDirectory: f.repo, history })
    );
    writeFileSync(
      path.join(folder, '22222222-2222-2222-2222-222222222222.json'),
      JSON.stringify({ sessionId: '22222222-2222-2222-2222-222222222222', workspaceDirectory: f.repo, history })
    );
    f.db.$sqlite
      .prepare(
        "INSERT INTO agent_sessions (id, target_id, native_id, surface, workspace_id, machine_id, started_at, last_event_at, status, source) VALUES ('M1', 'kiro', '22222222-2222-2222-2222-222222222222', 'ide', 'app', 'm1', '2026-09-01T00:00:00Z', '2026-09-01T00:10:00Z', 'ended', 'import')"
      )
      .run();
    const report = run(f, { sources: ['kiro-ide'], now: Date.now() + 86_400_000 });
    expect(report.sources['kiro-ide']).toMatchObject({ imported: 1, alreadyImported: 1 });
    const row = f.db.$sqlite.prepare("SELECT * FROM agent_sessions WHERE native_id = '11111111-1111-1111-1111-111111111111'").get() as Record<string, unknown>;
    expect(row).toMatchObject({ workspace_id: 'app', turns: 3, title: 'Old', surface: 'ide' });
    const prompts = readSessionContent(f.db, path.join(f.home, 'acc'), String(row.id)).filter((item) => item.kind === 'prompt');
    expect(prompts.map((item) => item.text)).toEqual(['line one\nline two', '@/x/y.md\nagain', 'third']);
  });
});

/* ---------------------------------------------------------------- cursor cli */

function blobId(data: Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

describe('import: Cursor CLI', () => {
  it('orders message blobs by walking the root and reads the query and the timestamp', () => {
    const f = fixture();
    const dir = path.join(f.paths.cursorChats, 'h', 'chat-1');
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({ createdAtMs: T0, updatedAtMs: T0 + 600_000, cwd: f.repo, hasConversation: true }));
    const message = (value: unknown) => Buffer.from(JSON.stringify(value));
    const blobs = [
      message({ role: 'system', content: 'sys' }),
      message({ role: 'user', content: [{ type: 'text', text: `<user_info>\nWorkspace Path: ${f.repo}\n</user_info>` }] }),
      message({
        role: 'user',
        content: [{ type: 'text', text: '<timestamp>Thursday, Oct 1, 2026, 3:00 PM (UTC+7)</timestamp>\n<user_query>\nwhy is it red\n</user_query>' }],
      }),
      message({
        role: 'assistant',
        content: [
          { type: 'reasoning', text: '' },
          { type: 'tool-call', toolCallId: 'c1', toolName: 'Shell', args: { command: 'pnpm lint' } },
        ],
      }),
      message({ role: 'tool', content: [{ type: 'tool-result', toolCallId: 'c1', toolName: 'Shell', result: 'exit code 1' }] }),
      message({ role: 'assistant', content: [{ type: 'text', text: 'fixed' }] }),
      message({ role: 'user', content: [{ type: 'text', text: '<user_query>second</user_query>' }] }),
      message({ role: 'user', content: [{ type: 'text', text: '<user_query>third</user_query>' }] }),
    ];
    const ids = blobs.map(blobId);
    // Root points at the messages in reverse order of the rows; the walk must still return them in the order of the references.
    const root = Buffer.concat(ids.flatMap((id) => [Buffer.from([0x0a, 0x20]), Buffer.from(id, 'hex')]));
    const rootId = blobId(root);
    const db = new DatabaseSync(path.join(dir, 'store.db'));
    db.exec('CREATE TABLE blobs (id TEXT PRIMARY KEY, data BLOB); CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);');
    [...blobs].reverse().forEach((blob) => db.prepare('INSERT INTO blobs VALUES (?, ?)').run(blobId(blob), blob));
    db.prepare('INSERT INTO blobs VALUES (?, ?)').run(rootId, root);
    db.prepare('INSERT INTO meta VALUES (?, ?)').run(
      '0',
      Buffer.from(JSON.stringify({ agentId: 'chat-1', latestRootBlobId: rootId, createdAt: T0 })).toString('hex')
    );
    db.close();
    const report = run(f, { sources: ['cursor-cli'] });
    expect(report.imported).toBe(1);
    const row = f.db.$sqlite.prepare('SELECT * FROM agent_sessions').get() as Record<string, unknown>;
    expect(row).toMatchObject({ target_id: 'cursor', surface: 'cli', native_id: 'chat-1', workspace_id: 'app', turns: 3 });
    const prompts = readSessionContent(f.db, path.join(f.home, 'acc'), String(row.id)).filter((item) => item.kind === 'prompt');
    expect(prompts.map((item) => item.text)).toEqual(['why is it red', 'second', 'third']);
    expect(prompts[0]?.ts).toBe(Date.parse('2026-10-01T08:00:00Z'));
  });

  it('parses the timestamp tag', () => {
    expect(parseCursorTimestamp('Friday, Nov 27, 2026, 2:28 PM (UTC+7)')).toBe(Date.parse('2026-11-27T07:28:00Z'));
    expect(parseCursorTimestamp('Monday, Jan 5, 2026, 12:05 AM (UTC-5)')).toBe(Date.parse('2026-01-05T05:05:00Z'));
    expect(parseCursorTimestamp('no date here')).toBeNull();
  });
});

/* ---------------------------------------------------------------- cursor ide */

describe('import: Cursor IDE', () => {
  it('reads composers and bubbles, places them by workspace, and skips drafts', () => {
    const f = fixture();
    mkdirSync(path.dirname(f.paths.cursorGlobalDb), { recursive: true });
    const db = new DatabaseSync(f.paths.cursorGlobalDb);
    db.exec('CREATE TABLE cursorDiskKV (key TEXT UNIQUE ON CONFLICT REPLACE, value BLOB)');
    const put = (key: string, value: unknown) => db.prepare('INSERT INTO cursorDiskKV VALUES (?, ?)').run(key, JSON.stringify(value));
    const at = (ms: number) => new Date(T0 + ms).toISOString();
    put('composerData:comp-1', {
      composerId: 'comp-1',
      name: 'Chat one',
      createdAt: T0,
      lastUpdatedAt: T0 + 600_000,
      unifiedMode: 'agent',
      modelConfig: { modelName: 'gpt' },
      fullConversationHeadersOnly: ['b1', 'b2', 'b3', 'b4', 'b5', 'b6'].map((bubbleId) => ({ bubbleId })),
    });
    put('composerData:comp-draft', { composerId: 'comp-draft', createdAt: T0, fullConversationHeadersOnly: [] });
    put('composerData:comp-lost', {
      composerId: 'comp-lost',
      createdAt: T0,
      lastUpdatedAt: T0 + 600_000,
      fullConversationHeadersOnly: [{ bubbleId: 'x1' }],
    });
    put('bubbleId:comp-1:b1', { type: 1, text: 'first', createdAt: at(0) });
    put('bubbleId:comp-1:b2', { type: 2, text: '', thinking: { text: 'hm' }, createdAt: at(1000) });
    put('bubbleId:comp-1:b3', {
      type: 2,
      text: '',
      createdAt: at(2000),
      toolFormerData: {
        toolCallId: 'k1',
        name: 'run_terminal_command_v2',
        rawArgs: '{"command":"pnpm test"}',
        result: '{"output":"exit status: 2"}',
        status: 'completed',
      },
    });
    put('bubbleId:comp-1:b4', { type: 2, text: 'done', createdAt: at(3000) });
    put('bubbleId:comp-1:b5', { type: 1, text: 'second', createdAt: at(4000) });
    put('bubbleId:comp-1:b6', { type: 1, text: 'third', createdAt: at(5000) });
    put('bubbleId:comp-lost:x1', { type: 1, text: 'lost', createdAt: at(0) });
    db.close();
    const wsDir = path.join(f.paths.cursorWorkspaceStorage, 'w1');
    mkdirSync(wsDir, { recursive: true });
    writeFileSync(path.join(wsDir, 'workspace.json'), JSON.stringify({ folder: pathToFileURL(f.repo).href }));
    const ws = new DatabaseSync(path.join(wsDir, 'state.vscdb'));
    ws.exec('CREATE TABLE ItemTable (key TEXT UNIQUE ON CONFLICT REPLACE, value BLOB)');
    ws.prepare('INSERT INTO ItemTable VALUES (?, ?)').run('composer.composerData', JSON.stringify({ allComposers: [{ composerId: 'comp-1' }] }));
    ws.close();

    const report = run(f, { sources: ['cursor'] });
    expect(report.sources.cursor).toMatchObject({ found: 3, imported: 2, skipped: { 'no conversation': 1 } });
    const row = f.db.$sqlite.prepare("SELECT * FROM agent_sessions WHERE native_id = 'comp-1'").get() as Record<string, unknown>;
    expect(row).toMatchObject({ target_id: 'cursor', surface: 'ide', workspace_id: 'app', turns: 3, title: 'Chat one', model: 'gpt' });
    const lost = f.db.$sqlite.prepare("SELECT workspace_id FROM agent_sessions WHERE native_id = 'comp-lost'").get() as { workspace_id: string };
    expect(lost.workspace_id).toBe(UNASSIGNED_WORKSPACE);
    expect((f.db.$sqlite.prepare("SELECT ok FROM agent_events WHERE type = 'shell.exec'").get() as { ok: number }).ok).toBe(0);
  });
});

describe('import: helpers', () => {
  it('classifies tools of the four agents', () => {
    expect(classifyTool('execute_bash', {}).kind).toBe('shell');
    expect(classifyTool('Shell', {}).kind).toBe('shell');
    expect(classifyTool('str_replace', {}).kind).toBe('edit');
    expect(classifyTool('fs_write', {}).kind).toBe('create');
    expect(classifyTool('@agent-control-center/resume_context', {}).mcp).toEqual({ server: 'agent-control-center', tool: 'resume_context' });
    expect(classifyTool('mcp-codegraph-codegraph_explore', {}).mcp).toEqual({ server: 'codegraph', tool: 'codegraph_explore' });
    expect(classifyTool('CallDynamicTool', { namespace: 'cursor', toolName: 'TodoWrite' }).mcp).toEqual({ server: 'cursor', tool: 'TodoWrite' });
    expect(classifyTool('read_file_v2', {}).category).toBe('read');
  });

  it('unwraps the JSON result Cursor gives a shell command', () => {
    expect(unwrapShellOutput('{"output":"boom\\n","exitCode":2,"rejected":false}')).toBe('exit status: 2\nboom\n');
    expect(unwrapShellOutput('{"exitCode":0}')).toBe('exit status: 0\n');
    expect(unwrapShellOutput('plain text')).toBe('plain text');
    expect(unwrapShellOutput('{"other":1}')).toBe('{"other":1}');
  });

  it('parses --since', () => {
    expect(parseSince('30d', NOW)).toBe(NOW - 30 * 86_400_000);
    expect(parseSince('2026-11-01')).toBe(Date.parse('2026-11-01'));
    expect(() => parseSince('soon')).toThrow(/--since/);
  });
});
