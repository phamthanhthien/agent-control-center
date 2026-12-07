import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase, type AccDatabase } from '../client.js';
import { defaultSourcePaths, parseHermesMessages, runImport, type SourcePaths } from './index.js';

const NOW = Date.parse('2026-11-27T12:00:00Z');
const T0 = Math.floor(Date.parse('2026-10-01T08:00:00Z') / 1000);

/** The documented v31 schema, reduced to the columns the reader uses plus a few it must ignore. */
const SCHEMA = `
CREATE TABLE sessions (
  id TEXT PRIMARY KEY, source TEXT NOT NULL, user_id TEXT, model TEXT, model_config TEXT, system_prompt TEXT,
  parent_session_id TEXT, started_at REAL NOT NULL, ended_at REAL, end_reason TEXT, message_count INTEGER DEFAULT 0,
  title TEXT, cwd TEXT, git_branch TEXT, input_tokens INTEGER DEFAULT 0
);
CREATE TABLE messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL REFERENCES sessions(id), role TEXT NOT NULL, content TEXT,
  tool_call_id TEXT, tool_calls TEXT, tool_name TEXT, timestamp REAL NOT NULL, token_count INTEGER, finish_reason TEXT,
  reasoning TEXT, active INTEGER DEFAULT 1, message_uid TEXT
);
CREATE TABLE schema_version (version INTEGER);
INSERT INTO schema_version VALUES (31);
`;

interface Fixture {
  home: string;
  repo: string;
  hermes: string;
  db: AccDatabase;
  paths: SourcePaths;
}

const made: string[] = [];

function fixture(): Fixture {
  const home = mkdtempSync(path.join(tmpdir(), 'acc-import-hermes-'));
  made.push(home);
  const repo = path.join(home, 'repo');
  const hermes = path.join(home, 'hermes-home');
  mkdirSync(repo, { recursive: true });
  mkdirSync(hermes, { recursive: true });
  const db = openDatabase(':memory:');
  db.$sqlite
    .prepare(
      "INSERT INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES ('app', ?, NULL, 'local', 'hybrid', '2026-11-01T00:00:00Z')"
    )
    .run(repo);
  const none = (name: string): string => path.join(home, name);
  const paths: SourcePaths = {
    kiroSessions: none('kiro-sessions'),
    kiroLegacySessions: none('kiro-legacy'),
    kiroCliDb: none('none.sqlite3'),
    cursorChats: none('cursor-chats'),
    cursorGlobalDb: none('cursor-global/state.vscdb'),
    cursorWorkspaceStorage: none('cursor-ws'),
    claudeProjects: none('claude-projects'),
    codexSessions: none('codex-sessions'),
    hermesHome: hermes,
  };
  return { home, repo, hermes, db, paths };
}

afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function run(f: Fixture, extra: Partial<Parameters<typeof runImport>[0]> = {}) {
  return runImport({ db: f.db, accHome: path.join(f.home, 'acc'), machineId: 'm1', paths: f.paths, now: NOW, sources: ['hermes'], ...extra });
}

interface Msg {
  role: string;
  content?: string | null;
  at: number;
  calls?: unknown[];
  callId?: string;
  active?: number;
}

interface Sess {
  id: string;
  parent?: string;
  source?: string;
  cwd?: string | null;
  title?: string | null;
  startAt?: number;
  endAt?: number | null;
  model?: string;
  config?: string;
  messages: Msg[];
}

/** Write a state.db with the documented schema into `dir`. `schema` replaces it to test a drifted store. */
function stateDb(dir: string, sessions: Sess[], schema: string = SCHEMA): void {
  mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(path.join(dir, 'state.db'));
  try {
    db.exec(schema);
    const insertSession = db.prepare(
      'INSERT INTO sessions (id, source, parent_session_id, model, model_config, started_at, ended_at, title, cwd) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    );
    const insertMessage = db.prepare(
      'INSERT INTO messages (session_id, role, content, tool_call_id, tool_calls, timestamp, active) VALUES (?, ?, ?, ?, ?, ?, ?)'
    );
    for (const s of sessions) {
      insertSession.run(
        s.id,
        s.source ?? 'cli',
        s.parent ?? null,
        s.model ?? null,
        s.config ?? null,
        s.startAt ?? T0,
        s.endAt === undefined ? T0 + 600 : s.endAt,
        s.title ?? null,
        s.cwd ?? null
      );
      for (const m of s.messages) {
        insertMessage.run(s.id, m.role, m.content ?? null, m.callId ?? null, m.calls ? JSON.stringify(m.calls) : null, m.at, m.active ?? 1);
      }
    }
  } finally {
    db.close();
  }
}

const call = (id: string, name: string, args: unknown) => ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } });

function conversation(cwd: string): Sess {
  return {
    id: 'hs-1',
    cwd,
    model: 'anthropic/claude-sonnet-4.6',
    title: 'Fix the build',
    messages: [
      { role: 'user', content: 'run the tests', at: T0 + 1 },
      { role: 'assistant', content: 'Running them.', at: T0 + 2, calls: [call('c1', 'terminal', { command: 'pnpm test' })] },
      { role: 'tool', callId: 'c1', content: JSON.stringify({ output: 'FAIL a.test.ts', exit_code: 1 }), at: T0 + 3 },
      {
        role: 'assistant',
        content: null,
        at: T0 + 4,
        calls: [call('c2', 'write_file', { path: path.join(cwd, 'src/a.ts'), content: 'export const a = 1;\n' })],
      },
      { role: 'tool', callId: 'c2', content: JSON.stringify({ bytes_written: 20 }), at: T0 + 5 },
      { role: 'assistant', content: 'Fixed.', at: T0 + 6 },
      { role: 'system', content: 'ignored', at: T0 + 7 },
    ],
  };
}

describe('import: Hermes', () => {
  it('parses prompts, replies, tool calls with results and skips what it does not know', () => {
    const steps = parseHermesMessages([
      {
        role: 'user',
        content: JSON.stringify([
          { type: 'text', text: 'multimodal hello' },
          { type: 'image_url', image_url: {} },
        ]),
        tsMs: 1000,
      },
      {
        role: 'assistant',
        content: '  ',
        tsMs: 2000,
        toolCalls: JSON.stringify([{ id: 'x', function: { name: 'read_file', arguments: '{"path":"a"}' } }, { nope: true }, 'junk']),
      },
      { role: 'tool', toolCallId: 'x', content: '{"error":"no such file"}', tsMs: 3000 },
      { role: 'tool', toolCallId: 'orphan', content: 'ignored', tsMs: 3500 },
      { role: 'assistant', content: 'done', tsMs: 4000, toolCalls: 'not json {' },
      { role: 'session_meta', content: 'x', tsMs: 5000 },
    ]);
    expect(steps.map((step) => step.kind)).toEqual(['prompt', 'tool', 'reply']);
    expect(steps[0]).toMatchObject({ text: 'multimodal hello' });
    expect(steps[1]).toMatchObject({ name: 'read_file', input: { path: 'a' }, ok: false });
  });

  it('stores a session with events, files and the exit status, and a second run adds nothing', () => {
    const f = fixture();
    stateDb(f.hermes, [conversation(f.repo)]);
    const first = run(f);
    expect(first.imported).toBe(1);
    expect(first.byWorkspace).toEqual({ app: 1 });
    expect(first.sources.hermes).toMatchObject({ found: 1, imported: 1, errors: [] });
    const row = f.db.$sqlite.prepare('SELECT * FROM agent_sessions').get() as Record<string, unknown>;
    expect(row).toMatchObject({
      target_id: 'hermes',
      surface: 'cli',
      source: 'import',
      native_id: 'hs-1',
      workspace_id: 'app',
      turns: 1,
      model: 'anthropic/claude-sonnet-4.6',
      title: 'Fix the build',
      file_edits: 1,
      tool_failures: 1,
    });
    const files = f.db.$sqlite.prepare('SELECT path FROM agent_session_files').all() as { path: string }[];
    expect(files.map((item) => item.path)).toEqual(['src/a.ts']);
    const second = run(f);
    expect(second.imported).toBe(0);
    expect(second.alreadyImported).toBe(1);
  });

  it('reads a compression chain as one session and ignores archived rows, carried-over rows and sub-agents', () => {
    const f = fixture();
    const carried: Msg = { role: 'user', content: 'start the migration', at: T0 + 1 };
    stateDb(f.hermes, [
      {
        id: 'root',
        cwd: f.repo,
        endAt: T0 + 100,
        messages: [
          carried,
          { role: 'assistant', content: 'old generation', at: T0 + 2, active: 0 },
          { role: 'assistant', content: 'summary kept', at: T0 + 3 },
        ],
      },
      {
        id: 'child',
        parent: 'root',
        cwd: f.repo,
        startAt: T0 + 101,
        endAt: T0 + 300,
        messages: [carried, { role: 'user', content: 'now the tests', at: T0 + 150 }],
      },
      {
        id: 'grandchild',
        parent: 'child',
        cwd: f.repo,
        startAt: T0 + 301,
        endAt: T0 + 500,
        messages: [{ role: 'assistant', content: 'all green', at: T0 + 400 }],
      },
      { id: 'helper', parent: 'root', source: 'subagent', cwd: f.repo, messages: [{ role: 'user', content: 'sub task', at: T0 + 10 }] },
      { id: 'helper2', parent: 'root', config: '{"_delegate_from":"root"}', cwd: f.repo, messages: [{ role: 'user', content: 'sub task 2', at: T0 + 11 }] },
    ]);
    const report = run(f);
    expect(report.imported).toBe(1);
    expect(report.sources.hermes?.skipped).toEqual({ 'sub-agent': 2 });
    const row = f.db.$sqlite.prepare('SELECT native_id, turns, started_at, ended_at FROM agent_sessions').get() as {
      native_id: string;
      turns: number;
      started_at: string;
    };
    expect(row).toMatchObject({ native_id: 'root', turns: 2 });
    expect(row.started_at).toBe(new Date(T0 * 1000).toISOString());
    const replies = f.db.$sqlite.prepare("SELECT COUNT(*) AS n FROM agent_events WHERE type = 'agent.reply'").get() as { n: number };
    expect(replies.n).toBe(2);
  });

  it('keeps an unknown or missing folder unassigned and skips empty, temp, running and old sessions', () => {
    const f = fixture();
    stateDb(f.hermes, [
      { id: 'elsewhere', cwd: '/Users/someone/elsewhere', messages: [{ role: 'user', content: 'a', at: T0 + 1 }] },
      { id: 'chat', source: 'telegram', cwd: null, startAt: T0 + 10, messages: [{ role: 'user', content: 'b', at: T0 + 11 }] },
      { id: 'empty', cwd: f.repo, messages: [{ role: 'assistant', content: 'hello?', at: T0 + 1 }] },
      { id: 'tmp', cwd: '/tmp/probe', messages: [{ role: 'user', content: 'c', at: T0 + 1 }] },
      { id: 'live', cwd: f.repo, endAt: null, messages: [{ role: 'user', content: 'd', at: NOW / 1000 - 60 }], startAt: NOW / 1000 - 120 },
    ]);
    const report = run(f);
    expect(report.imported).toBe(2);
    expect(report.unassigned).toBe(2);
    expect(report.sources.hermes?.skipped).toEqual({ 'no prompt': 1, 'temporary folder': 1, 'still running': 1 });
    expect(run(f, { since: T0 * 1000 + 3_600_000 }).sources.hermes?.skipped).toMatchObject({ 'before --since': 2 });
  });

  it('is read-only, honours --dry-run and leaves what the hooks captured', () => {
    const f = fixture();
    stateDb(f.hermes, [conversation(f.repo)]);
    expect(run(f, { dryRun: true }).imported).toBe(1);
    expect((f.db.$sqlite.prepare('SELECT COUNT(*) AS n FROM agent_sessions').get() as { n: number }).n).toBe(0);
    f.db.$sqlite
      .prepare(
        "INSERT INTO agent_sessions (id, target_id, native_id, surface, workspace_id, machine_id, started_at, last_event_at, status) VALUES ('H', 'hermes', 'hs-1', 'cli', 'app', 'm1', '2026-09-01T00:00:00Z', '2026-09-01T00:10:00Z', 'ended')"
      )
      .run();
    const report = run(f);
    expect(report.imported).toBe(0);
    expect(report.duplicatesOfHooks).toBe(1);
    // The original file was never opened for writing: it still has no -wal or -shm of its own.
    const check = new DatabaseSync(path.join(f.hermes, 'state.db'), { readOnly: true });
    expect((check.prepare('SELECT COUNT(*) AS n FROM messages').get() as { n: number }).n).toBe(7);
    check.close();
  });

  it('reads named profiles, and a store from an older schema or with an unknown table layout', () => {
    const f = fixture();
    stateDb(f.hermes, [conversation(f.repo)]);
    stateDb(path.join(f.hermes, 'profiles', 'coder'), [{ id: 'hs-coder', cwd: f.repo, messages: [{ role: 'user', content: 'from a profile', at: T0 + 1 }] }]);
    // An early store: no cwd, no active, no model_config, no tool columns at all.
    const old = `
      CREATE TABLE sessions (id TEXT PRIMARY KEY, source TEXT NOT NULL, started_at REAL NOT NULL, ended_at REAL);
      CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, role TEXT NOT NULL, content TEXT, timestamp REAL NOT NULL);
    `;
    mkdirSync(path.join(f.hermes, 'profiles', 'old'), { recursive: true });
    const db = new DatabaseSync(path.join(f.hermes, 'profiles', 'old', 'state.db'));
    db.exec(old);
    db.exec(
      `INSERT INTO sessions VALUES ('hs-old', 'cli', ${T0}, ${T0 + 60}); INSERT INTO messages (session_id, role, content, timestamp) VALUES ('hs-old', 'user', 'old store', ${T0 + 1});`
    );
    db.close();
    // A file that is not a Hermes store, and one whose sessions table has no id.
    mkdirSync(path.join(f.hermes, 'profiles', 'broken'), { recursive: true });
    const broken = new DatabaseSync(path.join(f.hermes, 'profiles', 'broken', 'state.db'));
    broken.exec('CREATE TABLE other (x TEXT); CREATE TABLE sessions (name TEXT);');
    broken.close();
    const report = run(f);
    expect(report.imported).toBe(3);
    expect(report.sources.hermes?.errors).toEqual([expect.stringContaining('no sessions table')]);
    const ids = (f.db.$sqlite.prepare('SELECT native_id FROM agent_sessions ORDER BY native_id').all() as { native_id: string }[]).map(
      (item) => item.native_id
    );
    expect(ids).toEqual(['hs-1', 'hs-coder', 'hs-old']);
  });

  it('does nothing when there is no Hermes home', () => {
    const f = fixture();
    rmSync(f.hermes, { recursive: true, force: true });
    expect(run(f)).toMatchObject({ imported: 0, sources: { hermes: { found: 0, errors: [] } } });
  });
});

describe('import: Hermes home', () => {
  it('reads HERMES_HOME only for the real home', () => {
    const old = process.env.HERMES_HOME;
    process.env.HERMES_HOME = path.join(tmpdir(), 'hermes-cfg');
    try {
      expect(defaultSourcePaths(path.join(tmpdir(), 'some-home')).hermesHome).toBe(path.join(tmpdir(), 'some-home', '.hermes'));
      expect(defaultSourcePaths().hermesHome).toBe(path.join(tmpdir(), 'hermes-cfg'));
    } finally {
      if (old === undefined) delete process.env.HERMES_HOME;
      else process.env.HERMES_HOME = old;
    }
  });
});
