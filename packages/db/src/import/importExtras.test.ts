import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { openDatabase, type AccDatabase } from '../client.js';
import { readSessionContent } from '../sessions/content.js';
import { getParentSession, listSessions, listSubagentSessions } from '../sessions/sessions.js';
import { extractImported, parseClaudeLines, parseCodexLines, runImport, subagentOf, type SourcePaths } from './index.js';

/* Sub-agent runs, token usage and thinking of the Claude Code and Codex importers (fixtures only, no real history). */

const NOW = Date.parse('2026-11-27T12:00:00Z');
const T0 = Date.parse('2026-10-01T08:00:00Z');
const at = (ms: number): string => new Date(T0 + ms).toISOString();
const jsonl = (lines: unknown[]): string => lines.map((line) => JSON.stringify(line)).join('\n');

interface Fixture {
  home: string;
  repo: string;
  db: AccDatabase;
  paths: SourcePaths;
}

function fixture(): Fixture {
  const home = mkdtempSync(path.join(tmpdir(), 'acc-import-extras-'));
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
  };
  return { home, repo, db, paths };
}

function run(f: Fixture, extra: Partial<Parameters<typeof runImport>[0]> = {}) {
  return runImport({ db: f.db, accHome: path.join(f.home, 'acc'), machineId: 'm1', paths: f.paths, now: NOW, ...extra });
}

function write(file: string, lines: unknown[]): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, jsonl(lines));
}

const row = (f: Fixture, nativeId: string): Record<string, unknown> =>
  f.db.$sqlite.prepare('SELECT * FROM agent_sessions WHERE native_id = ?').get(nativeId) as Record<string, unknown>;

/* ------------------------------------------------------------------ Claude Code */

const usage = (input: number, output: number, read = 0, write = 0) => ({
  input_tokens: input,
  output_tokens: output,
  cache_read_input_tokens: read,
  cache_creation_input_tokens: write,
});

/** One API message written as two lines (a text block and a tool_use block) with the same message id and usage. */
function claudeParent(cwd: string, withTask = true): unknown[] {
  const lines: unknown[] = [
    { type: 'user', sessionId: 'p1', timestamp: at(0), cwd, message: { role: 'user', content: 'Review the repo' } },
    {
      type: 'assistant',
      sessionId: 'p1',
      timestamp: at(1000),
      cwd,
      requestId: 'r1',
      message: {
        id: 'msg_1',
        role: 'assistant',
        model: 'claude-sonnet-4-5',
        usage: usage(10, 5, 100, 20),
        content: [
          { type: 'thinking', thinking: 'I should look at the tests first' },
          { type: 'text', text: 'Starting.' },
        ],
      },
    },
    {
      type: 'assistant',
      sessionId: 'p1',
      timestamp: at(1100),
      cwd,
      requestId: 'r1',
      message: {
        id: 'msg_1',
        role: 'assistant',
        usage: usage(10, 40, 100, 20),
        content: withTask
          ? [{ type: 'tool_use', id: 'task1', name: 'Task', input: { subagent_type: 'code-reviewer', description: 'Review src', prompt: 'x' } }]
          : [{ type: 'text', text: 'more' }],
      },
    },
  ];
  if (withTask)
    lines.push({
      type: 'user',
      sessionId: 'p1',
      timestamp: at(9000),
      cwd,
      toolUseResult: { agentId: 'a1b2c3d4', status: 'completed' },
      message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'task1', content: 'done' }] },
    });
  lines.push({
    type: 'assistant',
    sessionId: 'p1',
    timestamp: at(10_000),
    cwd,
    message: { id: 'msg_2', role: 'assistant', usage: usage(3, 7), content: [{ type: 'text', text: 'All reviewed.' }] },
  });
  return lines;
}

function claudeChild(cwd: string, parent = 'p1', agentId = 'a1b2c3d4'): unknown[] {
  const base = { isSidechain: true, agentId, sessionId: parent, cwd };
  return [
    { ...base, type: 'user', timestamp: at(2000), message: { role: 'user', content: 'Review src for bugs' } },
    {
      ...base,
      type: 'assistant',
      timestamp: at(3000),
      message: { id: 'msg_c1', role: 'assistant', model: 'claude-haiku-4-5', usage: usage(4, 6, 50, 0), content: [{ type: 'text', text: 'Found nothing.' }] },
    },
  ];
}

describe('import: Claude Code usage, thinking and sub-agents', () => {
  it('counts usage once per API message and keeps the final output count', () => {
    const parsed = parseClaudeLines(jsonl(claudeParent('/w')).split('\n'));
    // msg_1 (two lines, output 5 then 40) + msg_2
    expect(parsed.usage).toEqual({ input: 13, output: 47, cacheRead: 100, cacheWrite: 20 });
    const replies = parsed.steps.filter((step) => step.kind === 'reply') as { text: string; usage?: unknown }[];
    expect(replies[0]).toMatchObject({ text: 'Starting.', usage: { input: 10, output: 40, cacheRead: 100, cacheWrite: 20 } });
    expect(parsed.agentLabels.get('a1b2c3d4')).toBe('code-reviewer: Review src');
  });

  it('leaves usage empty when no line has any, and never invents zeros', () => {
    const parsed = parseClaudeLines(jsonl([{ type: 'user', timestamp: at(0), message: { role: 'user', content: 'hi' } }]).split('\n'));
    expect(parsed.usage).toBeUndefined();
  });

  it('reads thinking blocks only with the option on', () => {
    const lines = jsonl(claudeParent('/w')).split('\n');
    expect(parseClaudeLines(lines).steps.some((step) => step.kind === 'thought')).toBe(false);
    const thoughts = parseClaudeLines(lines, { withThinking: true }).steps.filter((step) => step.kind === 'thought');
    expect(thoughts).toEqual([expect.objectContaining({ text: 'I should look at the tests first' })]);
  });

  it('imports an old-layout sub-agent file as its own session linked to the parent, and a second run adds nothing', () => {
    const f = fixture();
    const dir = path.join(f.paths.claudeProjects, 'proj');
    write(path.join(dir, 'p1.jsonl'), claudeParent(f.repo));
    write(path.join(dir, 'agent-a1b2c3d4.jsonl'), claudeChild(f.repo));
    const first = run(f, { sources: ['claude'] });
    expect(first.imported).toBe(2);
    expect(first.subagents).toBe(1);
    const parent = row(f, 'p1');
    const child = row(f, 'p1:a1b2c3d4');
    expect(child).toMatchObject({ parent_native_id: 'p1', subagent_label: 'code-reviewer: Review src', workspace_id: 'app', turns: 1 });
    expect(child.tokens_input).toBe(4);
    expect(child.tokens_cache_read).toBe(50);
    expect(parent).toMatchObject({ tokens_input: 13, tokens_output: 47, tokens_cache_read: 100, tokens_cache_write: 20, subagent_label: null });
    // The child's usage is not part of the parent's totals.
    expect(parent.tokens_output).not.toBe(53);
    const second = run(f, { sources: ['claude'] });
    expect(second.imported).toBe(0);
    expect((f.db.$sqlite.prepare('SELECT COUNT(*) AS n FROM agent_sessions').get() as { n: number }).n).toBe(2);
  });

  it('reads the newer <session>/subagents layout and its meta file, and hides sub-agents from the default list', async () => {
    const f = fixture();
    const dir = path.join(f.paths.claudeProjects, 'proj');
    write(path.join(dir, 'p1.jsonl'), claudeParent(f.repo, false));
    const file = path.join(dir, 'p1', 'subagents', 'agent-ffff0000.jsonl');
    write(file, claudeChild(f.repo, 'p1', 'ffff0000'));
    writeFileSync(file.replace(/\.jsonl$/, '.meta.json'), JSON.stringify({ agentType: 'Explore', description: 'Find usages' }));
    expect(run(f, { sources: ['claude'] }).subagents).toBe(1);
    const child = row(f, 'p1:ffff0000');
    expect(child.subagent_label).toBe('Explore: Find usages');
    expect(child.parent_native_id).toBe('p1');
    expect((await listSessions(f.db)).map((session) => session.nativeId)).toEqual(['p1']);
    expect((await listSessions(f.db, { includeSubagents: true })).map((session) => session.nativeId).sort()).toEqual(['p1', 'p1:ffff0000']);
    const parent = (await listSessions(f.db))[0]!;
    const runs = await listSubagentSessions(f.db, parent);
    expect(runs.map((session) => session.nativeId)).toEqual(['p1:ffff0000']);
    expect((await getParentSession(f.db, runs[0]!))?.id).toBe(parent.id);
  });

  it('adds usage and sub-agent runs to a session imported before they were read', () => {
    const f = fixture();
    const dir = path.join(f.paths.claudeProjects, 'proj');
    write(path.join(dir, 'p1.jsonl'), claudeParent(f.repo));
    run(f, { sources: ['claude'] });
    // Simulate an import from before usage was read.
    f.db.$sqlite.exec(
      'UPDATE agent_sessions SET tokens_input = NULL, tokens_output = NULL, tokens_cache_read = NULL, tokens_cache_write = NULL, usage_checked_at = NULL'
    );
    write(path.join(dir, 'agent-a1b2c3d4.jsonl'), claudeChild(f.repo));
    const again = run(f, { sources: ['claude'] });
    expect(again.usageBackfilled).toBe(1);
    expect(again.imported).toBe(1);
    expect(row(f, 'p1')).toMatchObject({ tokens_input: 13, tokens_output: 47 });
    expect(row(f, 'p1')).not.toMatchObject({ usage_checked_at: null });
    // Checked once: the next run does not read the file for usage again.
    expect(run(f, { sources: ['claude'] }).usageBackfilled).toBe(0);
  });

  it('writes the usage of each turn to session_usage, and the rows add up to the session totals', () => {
    const f = fixture();
    write(path.join(f.paths.claudeProjects, 'proj', 'p1.jsonl'), claudeParent(f.repo));
    run(f, { sources: ['claude'] });
    const rows = f.db.$sqlite.prepare('SELECT * FROM session_usage WHERE session_id = ? ORDER BY turn_seq').all((row(f, 'p1') as { id: string }).id) as Record<
      string,
      number | string | null
    >[];
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((item) => item.agent_id === 'claude-code')).toBe(true);
    const total = (key: string): number => rows.reduce((sum, item) => sum + Number(item[key] ?? 0), 0);
    expect(total('input_tokens')).toBe(13);
    expect(total('output_tokens')).toBe(47);
    expect(total('cached_tokens')).toBe(120);
  });

  it('replaces the backfill row with a session row when an old import gets its usage', () => {
    const f = fixture();
    const dir = path.join(f.paths.claudeProjects, 'proj');
    write(path.join(dir, 'p1.jsonl'), claudeParent(f.repo));
    run(f, { sources: ['claude'] });
    f.db.$sqlite.exec(
      'UPDATE agent_sessions SET tokens_input = NULL, tokens_output = NULL, tokens_cache_read = NULL, tokens_cache_write = NULL, usage_checked_at = NULL'
    );
    f.db.$sqlite.exec('DELETE FROM session_usage');
    run(f, { sources: ['claude'] });
    const rows = f.db.$sqlite.prepare('SELECT * FROM session_usage').all();
    expect(rows).toMatchObject([{ turn_seq: null, input_tokens: 13, output_tokens: 47, cached_tokens: 120, source: 'import:session' }]);
  });

  it('stores thinking as collapsed thought content only with the flag, and the extractor ignores it', () => {
    const plain = fixture();
    write(path.join(plain.paths.claudeProjects, 'proj', 'p1.jsonl'), claudeParent(plain.repo));
    run(plain, { sources: ['claude'] });
    const none = readSessionContent(plain.db, path.join(plain.home, 'acc'), row(plain, 'p1').id as string);
    expect(none.some((record) => record.kind === 'thought')).toBe(false);

    const f = fixture();
    write(path.join(f.paths.claudeProjects, 'proj', 'p1.jsonl'), claudeParent(f.repo));
    run(f, { sources: ['claude'], withThinking: true });
    const id = row(f, 'p1').id as string;
    const records = readSessionContent(f.db, path.join(f.home, 'acc'), id);
    expect(records.filter((record) => record.kind === 'thought').map((record) => record.text)).toEqual(['I should look at the tests first']);
    expect(f.db.$sqlite.prepare("SELECT COUNT(*) AS n FROM agent_events WHERE session_id = ? AND type = 'agent.thought'").get(id)).toEqual({ n: 1 });
    const result = extractImported(f.db, [id], { accHome: path.join(f.home, 'acc'), llm: 'off' });
    expect(result.sessions + result.skipped).toBe(1);
    expect(JSON.stringify(f.db.$sqlite.prepare('SELECT * FROM memories').all())).not.toContain('look at the tests');
  });
});

/* ------------------------------------------------------------------ Codex */

function codexSession(cwd: string, id: string, source: unknown, extra: unknown[] = []): unknown[] {
  return [
    { timestamp: at(0), type: 'session_meta', payload: { id, timestamp: at(0), cwd, ...(source === undefined ? {} : { source }) } },
    { timestamp: at(100), type: 'turn_context', payload: { cwd, model: 'gpt-5-codex' } },
    { timestamp: at(1000), type: 'event_msg', payload: { type: 'user_message', message: `work for ${id}` } },
    {
      timestamp: at(1500),
      type: 'response_item',
      payload: {
        type: 'reasoning',
        summary: [
          { type: 'summary_text', text: '**Planning** the change' },
          { type: 'summary_text', text: 'Then run the tests' },
        ],
        encrypted_content: 'gAAAA-secret-blob',
      },
    },
    { timestamp: at(2000), type: 'event_msg', payload: { type: 'agent_message', message: 'done' } },
    {
      timestamp: at(2500),
      type: 'event_msg',
      payload: {
        type: 'token_count',
        info: {
          total_token_usage: { input_tokens: 1000, cached_input_tokens: 600, output_tokens: 80, reasoning_output_tokens: 30, total_tokens: 1080 },
          last_token_usage: { input_tokens: 1, cached_input_tokens: 0, output_tokens: 1, reasoning_output_tokens: 0, total_tokens: 2 },
        },
      },
    },
    { timestamp: at(2600), type: 'event_msg', payload: { type: 'token_count', info: null } },
    ...extra,
  ];
}

const codexPath = (f: Fixture, id: string): string => path.join(f.paths.codexSessions, '2026', '10', '01', `rollout-2026-10-01T08-00-00-${id}.jsonl`);
const PARENT = '0199aaaa-1111-7222-8333-444455556666';
const CHILD = '0199bbbb-1111-7222-8333-444455556666';

describe('import: Codex usage, thinking and sub-agents', () => {
  it('reads the last token_count total, moving the cached part out of the input', () => {
    const parsed = parseCodexLines(jsonl(codexSession('/w', 'x', undefined)).split('\n'));
    expect(parsed.usage).toEqual({ input: 400, cacheRead: 600, output: 80, reasoning: 30 });
    expect(parsed.subagentLabel).toBeUndefined();
  });

  it('reads reasoning summaries only with the option on, never the encrypted content', () => {
    const lines = jsonl(codexSession('/w', 'x', undefined)).split('\n');
    expect(parseCodexLines(lines).steps.some((step) => step.kind === 'thought')).toBe(false);
    const thoughts = parseCodexLines(lines, { withThinking: true }).steps.filter((step) => step.kind === 'thought');
    expect(thoughts).toHaveLength(1);
    expect(JSON.stringify(thoughts)).toContain('**Planning** the change\\n\\nThen run the tests');
    expect(JSON.stringify(thoughts)).not.toContain('gAAAA');
  });

  it('reads the sub-agent source shapes', () => {
    expect(subagentOf({ subagent: { thread_spawn: { parent_thread_id: PARENT, depth: 1, agent_nickname: 'Ada', agent_role: 'worker' } } })).toEqual({
      label: 'worker Ada',
      parentId: PARENT,
    });
    expect(subagentOf({ subagent: 'review' })).toEqual({ label: 'review' });
    expect(subagentOf({ subagent: { other: 'guardian' } })).toEqual({ label: 'guardian' });
    expect(subagentOf('cli')).toBeNull();
    expect(subagentOf(undefined)).toBeNull();
  });

  it('links a thread_spawn rollout to its parent whichever file is read first', () => {
    const f = fixture();
    write(codexPath(f, PARENT), codexSession(f.repo, PARENT, 'cli'));
    write(
      codexPath(f, CHILD).replace('08-00-00', '07-00-00'),
      codexSession(f.repo, CHILD, { subagent: { thread_spawn: { parent_thread_id: PARENT, depth: 1, agent_nickname: 'Ada', agent_role: 'worker' } } })
    );
    const report = run(f, { sources: ['codex'], withThinking: true });
    expect(report.imported).toBe(2);
    expect(report.subagents).toBe(1);
    expect(row(f, CHILD)).toMatchObject({
      parent_native_id: PARENT,
      subagent_label: 'worker Ada',
      tokens_input: 400,
      tokens_cache_read: 600,
      tokens_output: 80,
      tokens_reasoning: 30,
    });
    expect(row(f, PARENT)).toMatchObject({ parent_native_id: null, subagent_label: null, tokens_input: 400 });
    expect(run(f, { sources: ['codex'], withThinking: true }).imported).toBe(0);
  });

  it('keeps a review sub-agent without a parent as a sub-agent session, and gives old imports their usage', async () => {
    const f = fixture();
    write(codexPath(f, CHILD), codexSession(f.repo, CHILD, { subagent: 'review' }));
    run(f, { sources: ['codex'] });
    expect(row(f, CHILD)).toMatchObject({ subagent_label: 'review', parent_native_id: null });
    expect(await listSessions(f.db)).toHaveLength(0);

    write(codexPath(f, PARENT), codexSession(f.repo, PARENT, 'cli'));
    run(f, { sources: ['codex'] });
    f.db.$sqlite.exec(
      'UPDATE agent_sessions SET tokens_input = NULL, tokens_output = NULL, tokens_cache_read = NULL, tokens_reasoning = NULL, usage_checked_at = NULL'
    );
    const again = run(f, { sources: ['codex'] });
    expect(again.usageBackfilled).toBe(2);
    expect(row(f, PARENT)).toMatchObject({ tokens_input: 400, tokens_reasoning: 30 });
  });

  it('writes one session-level usage row, with the cached part of the input as cached tokens', () => {
    const f = fixture();
    write(codexPath(f, PARENT), codexSession(f.repo, PARENT, 'cli'));
    run(f, { sources: ['codex'] });
    const rows = f.db.$sqlite.prepare('SELECT * FROM session_usage').all();
    expect(rows).toMatchObject([{ agent_id: 'codex', turn_seq: null, input_tokens: 400, output_tokens: 80, cached_tokens: 600, source: 'import:session' }]);
  });

  it('stores reasoning summaries as thought content with the flag on', () => {
    const f = fixture();
    write(codexPath(f, PARENT), codexSession(f.repo, PARENT, 'cli'));
    run(f, { sources: ['codex'], withThinking: true });
    const records = readSessionContent(f.db, path.join(f.home, 'acc'), row(f, PARENT).id as string);
    expect(records.filter((record) => record.kind === 'thought')).toHaveLength(1);
  });
});
