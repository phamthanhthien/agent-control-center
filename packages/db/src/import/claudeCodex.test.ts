import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { openDatabase, type AccDatabase } from '../client.js';
import { readSessionContent } from '../sessions/content.js';
import {
  UNASSIGNED_WORKSPACE,
  defaultSourcePaths,
  extractImported,
  parseClaudeLines,
  parseCodexLines,
  runImport,
  splitPatch,
  type SourcePaths,
} from './index.js';

const NOW = Date.parse('2026-11-27T12:00:00Z');
const T0 = Date.parse('2026-10-01T08:00:00Z');
const at = (ms: number): string => new Date(T0 + ms).toISOString();
const FAKE_GH = `ghp_${'x'.repeat(36)}`;

interface Fixture {
  home: string;
  repo: string;
  db: AccDatabase;
  paths: SourcePaths;
}

function fixture(): Fixture {
  const home = mkdtempSync(path.join(tmpdir(), 'acc-import-cc-'));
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

const jsonl = (lines: unknown[], eol = '\n'): string => lines.map((line) => (typeof line === 'string' ? line : JSON.stringify(line))).join(eol);

/* ------------------------------------------------------------------ Claude Code */

function claudeLines(cwd: string, prompts: string[], extra: Record<string, unknown>[] = []): unknown[] {
  const lines: unknown[] = [
    { type: 'summary', summary: 'Fix the login bug', leafUuid: 'x' },
    { type: 'file-history-snapshot', files: [] },
    'this line is not JSON {',
    { type: 'queue-operation', timestamp: at(0) },
  ];
  prompts.forEach((text, i) => {
    const base = i * 10_000;
    lines.push({ type: 'user', uuid: `u${i}`, sessionId: 'cs-1', timestamp: at(base), cwd, gitBranch: 'main', message: { role: 'user', content: text } });
    lines.push({
      type: 'assistant',
      uuid: `a${i}`,
      sessionId: 'cs-1',
      timestamp: at(base + 1000),
      cwd,
      message: {
        role: 'assistant',
        model: 'claude-sonnet-4-5',
        content: [
          { type: 'thinking', thinking: 'hmm' },
          { type: 'text', text: `reply ${i}` },
        ],
      },
    });
    lines.push({
      type: 'assistant',
      timestamp: at(base + 2000),
      cwd,
      message: {
        role: 'assistant',
        content: [{ type: 'tool_use', id: `b${i}`, name: 'Bash', input: { command: i === 0 ? 'pnpm test' : 'git status' } }],
      },
    });
    lines.push({
      type: 'user',
      timestamp: at(base + 3000),
      cwd,
      message: {
        role: 'user',
        content: [{ type: 'tool_result', tool_use_id: `b${i}`, content: i === 0 ? 'exit status: 1\nFAIL' : 'clean', is_error: i === 0 }],
      },
    });
    lines.push({
      type: 'assistant',
      timestamp: at(base + 4000),
      cwd,
      message: {
        role: 'assistant',
        content: [
          { type: 'tool_use', id: `e${i}`, name: 'Edit', input: { file_path: path.join(cwd, 'src', `f${i}.ts`), old_string: 'a', new_string: 'b\nc' } },
        ],
      },
    });
    lines.push({
      type: 'user',
      timestamp: at(base + 5000),
      cwd,
      message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `e${i}`, content: [{ type: 'text', text: 'edited' }] }] },
    });
  });
  return [...lines, ...extra];
}

function claudeFile(f: Fixture, id: string, cwd: string, lines: unknown[], eol = '\n'): string {
  const dir = path.join(f.paths.claudeProjects, cwd.replace(/[^A-Za-z0-9]/g, '-'));
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${id}.jsonl`);
  writeFileSync(file, jsonl(lines, eol));
  return file;
}

describe('import: Claude Code', () => {
  it('parses prompts, replies, tool calls with results, model and title, and skips bad and unknown lines', () => {
    const parsed = parseClaudeLines(
      jsonl(
        claudeLines(
          '/w/repo',
          ['first', 'second'],
          [
            { type: 'user', timestamp: at(60_000), cwd: '/w/repo', isMeta: true, message: { role: 'user', content: 'meta text' } },
            { type: 'user', timestamp: at(61_000), cwd: '/w/repo', message: { role: 'user', content: '<command-name>/clear</command-name>' } },
            { type: 'assistant', isSidechain: true, timestamp: at(62_000), message: { role: 'assistant', content: 'sub-agent chatter' } },
            { type: 'user', timestamp: at(63_000), cwd: '/w/repo', message: { role: 'user', content: [{ type: 'text', text: 'blocks prompt' }] } },
          ]
        )
      ).split('\n')
    );
    expect(parsed.steps.filter((step) => step.kind === 'prompt').map((step) => (step as { text: string }).text)).toEqual(['first', 'second', 'blocks prompt']);
    expect(parsed.steps.filter((step) => step.kind === 'reply')).toHaveLength(2);
    const tools = parsed.steps.filter((step) => step.kind === 'tool') as Extract<(typeof parsed.steps)[number], { kind: 'tool' }>[];
    expect(tools.map((tool) => [tool.name, tool.ok])).toEqual([
      ['Bash', false],
      ['Edit', true],
      ['Bash', true],
      ['Edit', true],
    ]);
    expect(tools[1]!.output).toBe('edited');
    expect(parsed).toMatchObject({ model: 'claude-sonnet-4-5', title: 'Fix the login bug', cwds: ['/w/repo'], startedMs: T0, endedMs: T0 + 63_000 });
  });

  it('uses the first prompt as the title when there is no summary', () => {
    const parsed = parseClaudeLines(
      jsonl([{ type: 'user', timestamp: at(0), cwd: '/w', message: { role: 'user', content: 'Explain   the\nbuild' } }]).split('\n')
    );
    expect(parsed.title).toBe('Explain the build');
  });

  it('stores a session in the right workspace, with events, files and content, and is idempotent', () => {
    const f = fixture();
    claudeFile(f, 'cs-1', f.repo, claudeLines(f.repo, ['first question', `use ${FAKE_GH}`]));
    const first = run(f, { sources: ['claude'] });
    expect(first.imported).toBe(1);
    expect(first.byWorkspace).toEqual({ app: 1 });
    expect(first.byTool).toEqual({ 'claude-code/cli': 1 });
    const row = f.db.$sqlite.prepare('SELECT * FROM agent_sessions').get() as Record<string, unknown>;
    expect(row).toMatchObject({
      target_id: 'claude-code',
      surface: 'cli',
      source: 'import',
      native_id: 'cs-1',
      workspace_id: 'app',
      turns: 2,
      model: 'claude-sonnet-4-5',
      title: 'Fix the login bug',
      file_edits: 2,
      tool_failures: 1,
      status: 'ended',
    });
    const files = f.db.$sqlite.prepare('SELECT path, added, removed FROM agent_session_files ORDER BY path').all() as { path: string; added: number }[];
    expect(files.map((item) => item.path)).toEqual(['src/f0.ts', 'src/f1.ts']);
    expect(files[0]!.added).toBe(2);
    const content = readSessionContent(f.db, path.join(f.home, 'acc'), String(row.id));
    expect(content.find((item) => item.kind === 'shell')).toMatchObject({ command: 'pnpm test', ok: false });
    expect(JSON.stringify(content)).not.toContain(FAKE_GH);

    const second = run(f, { sources: ['claude'] });
    expect(second.imported).toBe(0);
    expect(second.alreadyImported).toBe(1);
    expect((f.db.$sqlite.prepare('SELECT COUNT(*) AS n FROM agent_sessions').get() as { n: number }).n).toBe(1);
  });

  it('keeps an unknown folder unassigned, skips temp folders, empty sessions and sub-agent files', () => {
    const f = fixture();
    claudeFile(f, 'cs-out', '/Users/someone/elsewhere', claudeLines('/Users/someone/elsewhere', ['a']));
    claudeFile(f, 'cs-tmp', '/private/var/folders/x/T/acc-memory-llm-abc', claudeLines('/private/var/folders/x/T/acc-memory-llm-abc', ['a']));
    claudeFile(f, 'cs-empty', f.repo, [{ type: 'file-history-snapshot', files: [] }]);
    claudeFile(f, 'agent-1234abcd', f.repo, claudeLines(f.repo, ['sub agent']));
    const report = run(f, { sources: ['claude'] });
    expect(report.imported).toBe(1);
    expect(report.byWorkspace).toEqual({ [UNASSIGNED_WORKSPACE]: 1 });
    expect(report.unassignedFolders).toEqual({ '/Users/someone/elsewhere': 1 });
    expect(report.sources.claude?.skipped).toMatchObject({ 'temporary folder': 1, 'no conversation': 1 });
    expect(report.sources.claude?.found).toBe(3);
  });

  it('honours --since, --dry-run and a session that is still running', () => {
    const f = fixture();
    claudeFile(f, 'cs-1', f.repo, claudeLines(f.repo, ['a']));
    const dry = run(f, { sources: ['claude'], dryRun: true });
    expect(dry.imported).toBe(1);
    expect(dry.rows[0]!.id).toBe('(dry run)');
    expect((f.db.$sqlite.prepare('SELECT COUNT(*) AS n FROM agent_sessions').get() as { n: number }).n).toBe(0);
    expect(run(f, { sources: ['claude'], since: T0 + 3_600_000 }).sources.claude?.skipped).toEqual({ 'before --since': 1 });
    expect(run(f, { sources: ['claude'], now: T0 + 60_000 }).sources.claude?.skipped).toEqual({ 'still running': 1 });
  });

  it('leaves a session the hooks already captured, by id or by overlapping time', () => {
    const f = fixture();
    claudeFile(f, 'cs-hook', f.repo, claudeLines(f.repo, ['a']));
    claudeFile(f, 'cs-overlap', f.repo, claudeLines(f.repo, ['a']));
    const insert = f.db.$sqlite.prepare(
      "INSERT INTO agent_sessions (id, target_id, native_id, surface, workspace_id, machine_id, started_at, last_event_at, status) VALUES (?, 'claude-code', ?, 'cli', 'app', 'm1', ?, ?, 'ended')"
    );
    insert.run('H1', 'cs-hook', '2026-09-01T00:00:00Z', '2026-09-01T00:10:00Z');
    insert.run('H2', 'live', at(5_000), at(6_000));
    const report = run(f, { sources: ['claude'] });
    expect(report.imported).toBe(0);
    expect(report.duplicatesOfHooks).toBe(2);
  });

  it('reads CRLF files and runs --extract over the imported session without a network call', () => {
    const f = fixture();
    claudeFile(f, 'cs-1', f.repo, claudeLines(f.repo, ['first', 'second', 'third']), '\r\n');
    const report = run(f, { sources: ['claude'] });
    expect(report.imported).toBe(1);
    const extracted = extractImported(
      f.db,
      report.rows.map((row) => row.id),
      { accHome: path.join(f.home, 'acc'), llm: 'off' }
    );
    expect(extracted.sessions + extracted.skipped).toBe(1);
  });
});

/* ------------------------------------------------------------------ Codex */

function codexLines(cwd: string, prompts: string[]): unknown[] {
  const lines: unknown[] = [
    {
      timestamp: at(0),
      type: 'session_meta',
      payload: { id: 'cx-1', timestamp: at(0), cwd, originator: 'codex_cli_rs', cli_version: '0.65.0', git: { branch: 'main' } },
    },
    {
      timestamp: at(100),
      type: 'response_item',
      payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<environment_context>\n<cwd>/x</cwd>\n</environment_context>' }] },
    },
    '{"broken": ',
    { timestamp: at(200), type: 'turn_context', payload: { cwd, model: 'gpt-5-codex' } },
    { timestamp: at(300), type: 'event_msg', payload: { type: 'token_count', info: null } },
  ];
  prompts.forEach((text, i) => {
    const base = 1000 + i * 10_000;
    lines.push({ timestamp: at(base), type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text }] } });
    lines.push({ timestamp: at(base), type: 'event_msg', payload: { type: 'user_message', message: text } });
    lines.push({ timestamp: at(base + 500), type: 'response_item', payload: { type: 'reasoning', summary: [] } });
    lines.push({
      timestamp: at(base + 1000),
      type: 'response_item',
      payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: `reply ${i}` }] },
    });
    lines.push({ timestamp: at(base + 1000), type: 'event_msg', payload: { type: 'agent_message', message: `reply ${i}` } });
    lines.push({
      timestamp: at(base + 2000),
      type: 'response_item',
      payload: { type: 'function_call', name: 'shell', call_id: `s${i}`, arguments: JSON.stringify({ command: ['bash', '-lc', 'pnpm test'], workdir: cwd }) },
    });
    lines.push({
      timestamp: at(base + 3000),
      type: 'response_item',
      payload: {
        type: 'function_call_output',
        call_id: `s${i}`,
        output: JSON.stringify({ output: i === 0 ? 'FAIL\n' : 'ok\n', metadata: { exit_code: i === 0 ? 1 : 0, duration_seconds: 1 } }),
      },
    });
    const patch = `*** Begin Patch\n*** Update File: src/f${i}.ts\n@@\n-a\n+b\n+c\n*** Add File: src/new${i}.ts\n+hello\n*** End Patch`;
    lines.push({
      timestamp: at(base + 4000),
      type: 'response_item',
      payload: { type: 'custom_tool_call', name: 'apply_patch', call_id: `p${i}`, input: patch },
    });
    lines.push({ timestamp: at(base + 5000), type: 'response_item', payload: { type: 'custom_tool_call_output', call_id: `p${i}`, output: 'Done!' } });
  });
  return lines;
}

function codexFile(f: Fixture, id: string, lines: unknown[], day = '2026/10/01'): string {
  const dir = path.join(f.paths.codexSessions, ...day.split('/'));
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `rollout-2026-10-01T08-00-00-${id}.jsonl`);
  writeFileSync(file, jsonl(lines));
  return file;
}

const UUID_A = '0199aaaa-1111-7222-8333-444455556666';

describe('import: Codex', () => {
  it('parses messages, shell calls with exit codes and apply_patch per file, and skips what it does not know', () => {
    const parsed = parseCodexLines(jsonl(codexLines('/w/repo', ['do it', 'again'])).split('\n'));
    expect(parsed).toMatchObject({ id: 'cx-1', cwds: ['/w/repo'], model: 'gpt-5-codex', startedMs: T0 });
    expect(parsed.steps.filter((step) => step.kind === 'prompt').map((step) => (step as { text: string }).text)).toEqual(['do it', 'again']);
    expect(parsed.steps.filter((step) => step.kind === 'reply')).toHaveLength(2);
    const tools = parsed.steps.filter((step) => step.kind === 'tool') as Extract<(typeof parsed.steps)[number], { kind: 'tool' }>[];
    expect(tools.map((tool) => [tool.name, tool.ok])).toEqual([
      ['shell', false],
      ['apply_patch', undefined],
      ['apply_patch', undefined],
      ['shell', true],
      ['apply_patch', undefined],
      ['apply_patch', undefined],
    ]);
    expect(tools[0]).toMatchObject({ input: { command: 'pnpm test' } });
    expect(tools[0]!.output).toBe('exit status: 1\nFAIL\n');
    expect(tools[1]).toMatchObject({ input: { path: 'src/f0.ts' }, output: 'Done!' });
  });

  it('reads the first-generation format (no envelope) and local_shell_call', () => {
    const parsed = parseCodexLines(
      jsonl([
        { id: 'old-1', timestamp: at(0), instructions: 'x' },
        { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'hello' }] },
        { type: 'local_shell_call', call_id: 'l1', status: 'completed', action: { type: 'exec', command: ['ls', '-la'] } },
        { type: 'function_call_output', call_id: 'l1', output: 'Exit code: 2\nWall time: 0.1 seconds\nOutput:\nnope' },
        { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'done' }] },
      ]).split('\n')
    );
    expect(parsed.id).toBe('old-1');
    expect(parsed.steps.map((step) => step.kind)).toEqual(['prompt', 'tool', 'reply']);
    expect(parsed.steps[1]).toMatchObject({ name: 'shell', input: { command: 'ls -la' }, ok: false, output: 'exit status: 2\nnope' });
  });

  it('splits an apply_patch envelope per file', () => {
    expect(splitPatch('*** Begin Patch\n*** Update File: a.ts\n@@\n-x\n+y\n*** Delete File: b.ts\n*** End Patch')).toEqual([
      { path: 'a.ts', op: 'update', patch: '@@\n-x\n+y' },
      { path: 'b.ts', op: 'delete', patch: '' },
    ]);
  });

  it('stores a session in the right workspace and is idempotent', () => {
    const f = fixture();
    codexFile(f, UUID_A, codexLines(f.repo, ['first', 'second']));
    const first = run(f, { sources: ['codex'] });
    expect(first.imported).toBe(1);
    expect(first.byWorkspace).toEqual({ app: 1 });
    const row = f.db.$sqlite.prepare('SELECT * FROM agent_sessions').get() as Record<string, unknown>;
    expect(row).toMatchObject({
      target_id: 'codex',
      surface: 'cli',
      source: 'import',
      native_id: 'cx-1',
      workspace_id: 'app',
      turns: 2,
      model: 'gpt-5-codex',
      title: 'first',
      file_edits: 4,
      tool_failures: 1,
    });
    const files = f.db.$sqlite.prepare('SELECT path FROM agent_session_files ORDER BY path').all() as { path: string }[];
    expect(files.map((item) => item.path)).toEqual(['src/f0.ts', 'src/f1.ts', 'src/new0.ts', 'src/new1.ts']);
    const second = run(f, { sources: ['codex'] });
    expect(second.imported).toBe(0);
    expect(second.alreadyImported).toBe(1);
  });

  it('falls back to the id in the file name, maps an unknown folder to unassigned, and skips empty sessions', () => {
    const f = fixture();
    codexFile(
      f,
      UUID_A,
      codexLines('/Users/someone/elsewhere', ['a']).filter((line) => !(typeof line === 'object' && (line as { type: string }).type === 'session_meta'))
    );
    codexFile(f, '0199bbbb-1111-7222-8333-444455556666', [{ timestamp: at(0), type: 'session_meta', payload: { id: 'cx-empty', cwd: f.repo } }], '2026/10/02');
    const report = run(f, { sources: ['codex'] });
    expect(report.imported).toBe(1);
    expect(report.unassigned).toBe(1);
    expect(report.sources.codex?.skipped).toEqual({ 'no prompt': 1 });
    expect((f.db.$sqlite.prepare('SELECT native_id FROM agent_sessions').get() as { native_id: string }).native_id).toBe(UUID_A);
  });

  it('honours --since and --dry-run, and leaves what the hooks captured', () => {
    const f = fixture();
    codexFile(f, UUID_A, codexLines(f.repo, ['a']));
    expect(run(f, { sources: ['codex'], dryRun: true }).imported).toBe(1);
    expect((f.db.$sqlite.prepare('SELECT COUNT(*) AS n FROM agent_sessions').get() as { n: number }).n).toBe(0);
    expect(run(f, { sources: ['codex'], since: T0 + 3_600_000 }).sources.codex?.skipped).toEqual({ 'before --since': 1 });
    f.db.$sqlite
      .prepare(
        "INSERT INTO agent_sessions (id, target_id, native_id, surface, workspace_id, machine_id, started_at, last_event_at, status) VALUES ('H', 'codex', 'cx-1', 'cli', 'app', 'm1', '2026-09-01T00:00:00Z', '2026-09-01T00:10:00Z', 'ended')"
      )
      .run();
    const report = run(f, { sources: ['codex'] });
    expect(report.imported).toBe(0);
    expect(report.duplicatesOfHooks).toBe(1);
  });
});

describe('import: source paths', () => {
  it('derives both folders from an injected home, and reads CLAUDE_CONFIG_DIR and CODEX_HOME only for the real home', () => {
    const old = { claude: process.env.CLAUDE_CONFIG_DIR, codex: process.env.CODEX_HOME };
    process.env.CLAUDE_CONFIG_DIR = path.join(tmpdir(), 'claude-cfg');
    process.env.CODEX_HOME = path.join(tmpdir(), 'codex-cfg');
    try {
      const injected = defaultSourcePaths(path.join(tmpdir(), 'some-home'));
      expect(injected.claudeProjects).toBe(path.join(tmpdir(), 'some-home', '.claude', 'projects'));
      expect(injected.codexSessions).toBe(path.join(tmpdir(), 'some-home', '.codex', 'sessions'));
      const real = defaultSourcePaths();
      expect(real.claudeProjects).toBe(path.join(tmpdir(), 'claude-cfg', 'projects'));
      expect(real.codexSessions).toBe(path.join(tmpdir(), 'codex-cfg', 'sessions'));
    } finally {
      if (old.claude === undefined) delete process.env.CLAUDE_CONFIG_DIR;
      else process.env.CLAUDE_CONFIG_DIR = old.claude;
      if (old.codex === undefined) delete process.env.CODEX_HOME;
      else process.env.CODEX_HOME = old.codex;
    }
  });
});
