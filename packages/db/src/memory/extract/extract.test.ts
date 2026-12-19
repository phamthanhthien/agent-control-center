import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase, type AccDatabase } from '../../client.js';
import { addCorrection, listCorrections } from '../../corrections/store.js';
import { setContentState } from '../../sessions/content.js';
import { addMemory, approveMemory, getMemory, listMemories, listSources, pinMemory, recordRecalls, setMemorySetting, type MemoryRow } from '../index.js';
import { addMemoryChecked, contradicts, listOpenConflicts, resolveConflict, scanNewMemory, settlePair } from './conflicts.js';
import { ARCHIVE_BELOW, archiveStalePending, decayMemories, detectStale, maintainIfDue, pathsIn, runMaintenance, strengthAfter } from './lifecycle.js';
import { buildExcerpt, buildPrompt, parseItems, providerAvailable, type Runner } from './llm.js';
import { withExtractLock, extractRunning } from './lock.js';
import { backfill, extractSession, llmCallsToday, makeContext, parseVerdicts, pendingSessions, runPending, storeFacts } from './pipeline.js';
import { detectCorrections, detectExplicit, detectFixes } from './rules.js';
import { loadSlice, normalizeCommand } from './slice.js';

const DAY = 86_400_000;
const T0 = Date.parse('2026-11-20T09:00:00.000Z');
const NOW = T0 + 3 * 3_600_000;
const FAKE_TOKEN = `ghp_${'a1B2c3D4e5'.repeat(4)}`;
const FAKE_PASSWORD = 'hunter2hunter2';

interface EventSpec {
  type: string;
  at: number;
  ok?: boolean | null;
  path?: string;
  meta?: Record<string, unknown>;
}

interface ContentSpec {
  at: number;
  kind: 'prompt' | 'reply' | 'tool' | 'shell';
  text?: string;
  command?: string;
  output?: string;
  tool?: string;
  /** Index into the events of the session that this record belongs to. */
  event?: number;
}

let dir: string;
let db: AccDatabase;
let counter = 0;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'acc-extract-'));
  db = openDatabase(':memory:');
  db.$sqlite
    .prepare("INSERT INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES (?, ?, NULL, 'local', 'hybrid', '2026-11-01T00:00:00Z')")
    .run('repo-a', path.join(dir, 'repo-a'));
  db.$sqlite
    .prepare("INSERT INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES (?, ?, NULL, 'local', 'hybrid', '2026-11-01T00:00:00Z')")
    .run('repo-b', path.join(dir, 'repo-b'));
  mkdirSync(path.join(dir, 'repo-a'), { recursive: true });
  mkdirSync(path.join(dir, 'repo-b'), { recursive: true });
});

afterEach(() => {
  closeDatabase(db);
  rmSync(dir, { recursive: true, force: true });
});

function id(prefix: string): string {
  counter += 1;
  return `${prefix}${String(counter).padStart(6, '0')}`;
}

/** A session with its events, and optionally stored content records. Returns ids so tests can point at events. */
function session(options: {
  target?: string;
  workspace?: string;
  turns?: number;
  status?: string;
  ended?: boolean;
  events?: EventSpec[];
  content?: ContentSpec[];
  lastAt?: number;
}): { id: string; events: string[] } {
  const sid = id('SESSION');
  const events = options.events ?? [];
  const turns = options.turns ?? 3;
  const last = options.lastAt ?? Math.max(T0, ...events.map((event) => event.at));
  db.$sqlite
    .prepare(
      `INSERT INTO agent_sessions (id, target_id, native_id, inferred, surface, workspace_id, machine_id, member_id, started_at, last_event_at, ended_at, status, turns)
       VALUES (?, ?, ?, 0, 'cli', ?, 'm1', 'me', ?, ?, ?, ?, ?)`
    )
    .run(
      sid,
      options.target ?? 'kiro',
      sid,
      options.workspace ?? 'repo-a',
      new Date(T0).toISOString(),
      new Date(last).toISOString(),
      options.ended === false ? null : new Date(last).toISOString(),
      options.status ?? 'ended',
      turns
    );
  const ids: string[] = [];
  events.forEach((event, seq) => {
    const eid = id('EVENT');
    ids.push(eid);
    db.$sqlite
      .prepare(
        'INSERT INTO agent_events (id, session_id, seq, ts, type, native, tool, category, path, ok, meta_json) VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?)'
      )
      .run(
        eid,
        sid,
        seq,
        new Date(event.at).toISOString(),
        event.type,
        'native',
        event.path ?? null,
        event.ok === undefined || event.ok === null ? null : event.ok ? 1 : 0,
        JSON.stringify(event.meta ?? {})
      );
  });
  if (options.content?.length) writeContent(sid, ids, options.content, options.workspace ?? 'repo-a');
  return { id: sid, events: ids };
}

function writeContent(sid: string, eventIds: string[], records: ContentSpec[], workspace: string): void {
  const rel = `2026-11/${sid}/content.ndjson.gz`;
  const abs = path.join(dir, 'content', ...rel.split('/'));
  mkdirSync(path.dirname(abs), { recursive: true });
  const lines = records.map((record) =>
    JSON.stringify({
      eid: record.event === undefined ? null : eventIds[record.event],
      ts: record.at,
      kind: record.kind,
      text: record.text,
      command: record.command,
      output: record.output,
      tool: record.tool,
      input: record.tool && record.command ? JSON.stringify({ command: record.command }) : undefined,
    })
  );
  const member = gzipSync(Buffer.from(`${lines.join('\n')}\n`, 'utf8'));
  writeFileSync(abs, member);
  records.forEach((record, line) => {
    db.$sqlite
      .prepare(
        'INSERT INTO agent_content (id, session_id, event_id, ts, kind, file, member_offset, member_length, line, size, tool, use_id) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, NULL)'
      )
      .run(
        `${sid}:cid${line}`,
        sid,
        record.event === undefined ? null : eventIds[record.event],
        new Date(record.at).toISOString(),
        record.kind,
        rel,
        member.length,
        line,
        lines[line]!.length,
        record.tool ?? null
      );
  });
  void workspace;
}

const turnStart = (at: number): EventSpec => ({ type: 'turn.start', at });

/** The shape of the two Kiro runs the rule tier looks for: `pnpm test` fails, a file is edited, it passes. */
function fixSession(options: { workspace?: string; target?: string; contentOn?: boolean } = {}): { id: string; events: string[] } {
  const events: EventSpec[] = [
    turnStart(T0),
    { type: 'shell.exec', at: T0 + 1000, ok: false, meta: { program: 'pnpm', sub: 'test' } },
    { type: 'file.edit', at: T0 + 2000, path: 'packages/db/src/store.ts', meta: { op: 'edit' } },
    turnStart(T0 + 3000),
    { type: 'shell.exec', at: T0 + 4000, ok: true, meta: { program: 'pnpm', sub: 'test' } },
    turnStart(T0 + 5000),
  ];
  const content: ContentSpec[] | undefined =
    options.contentOn === false
      ? undefined
      : [
          { at: T0, kind: 'prompt', text: 'Make the tests pass again', event: 0 },
          {
            at: T0 + 1000,
            kind: 'tool',
            tool: 'shell',
            command: 'cd /repo && pnpm test 2>&1 | tail -n 20',
            output: 'exit status: 1\n FAIL store.test.ts\nTypeError: cannot read properties of undefined',
            event: 1,
          },
          { at: T0 + 4000, kind: 'tool', tool: 'shell', command: 'pnpm test', output: 'exit status: 0\nTests 12 passed', event: 4 },
        ];
  if (options.contentOn === false) setContentState(db, options.workspace ?? 'repo-a', 'off');
  return session({ workspace: options.workspace, target: options.target, events, content });
}

/** A CLI stand-in. `answers` is consumed one call at a time; every call is kept for inspection. */
function fakeRunner(answers: (string | Error)[] = [], login = true): { runner: Runner; calls: { command: string; args: string[]; cwd: string }[] } {
  const calls: { command: string; args: string[]; cwd: string }[] = [];
  const runner: Runner = (command, args, options) => {
    calls.push({ command, args, cwd: options.cwd });
    if (args[0] === 'whoami' || args[0] === 'status') return { status: login ? 0 : 1, stdout: login ? 'Logged in as test' : 'Not logged in', stderr: '' };
    const next = answers.shift();
    if (next instanceof Error) return { status: 1, stdout: '', stderr: next.message };
    return { status: 0, stdout: next ?? '[]', stderr: '' };
  };
  return { runner, calls };
}

const llmCalls = (calls: { args: string[] }[]) => calls.filter((call) => call.args[0] !== 'whoami' && call.args[0] !== 'status');

function ctxOf(runner?: Runner, extra: Partial<Parameters<typeof makeContext>[0]> = {}) {
  return makeContext({ accHome: dir, now: NOW, runner, trigger: 'manual', ...extra });
}

const memories = (): MemoryRow[] => listMemories(db, { status: ['active', 'pending', 'archived', 'superseded'], limit: 500 }).rows;

/* ------------------------------------------------------------------ rule tier */

describe('rule tier: fixes', () => {
  it('finds a fix when a command fails, a file is edited and the same command passes', () => {
    const { id: sid } = fixSession();
    const slice = loadSlice(db, sid, { accHome: dir })!;
    const fixes = detectFixes(slice);
    expect(fixes).toHaveLength(1);
    expect(fixes[0]!.text).toContain('pnpm test');
    expect(fixes[0]!.text).toContain('store.ts');
    expect(fixes[0]!.text).toContain('TypeError');
    expect(fixes[0]!.evidence).toBe('fix');
  });

  it('stores it as an active auto-rule fix with a source that points at the passing run', () => {
    const { id: sid, events } = fixSession();
    const run = extractSession(db, sid, ctxOf(undefined, { llm: 'off' }));
    expect(run.rule).toMatchObject({ created: 1, pending: 0 });
    const [fix] = memories().filter((memory) => memory.type === 'fix');
    expect(fix).toMatchObject({ status: 'active', originMethod: 'auto-rule', scope: 'repo', originWorkspace: 'repo-a' });
    expect(fix!.confidence).toBeCloseTo(0.85, 5);
    const [source] = listSources(db, fix!.id);
    expect(source).toMatchObject({ sessionId: sid, eventId: events[4], method: 'auto-rule' });
  });

  it('is not a fix when nothing was edited between the failure and the pass', () => {
    const { id: sid } = session({
      events: [
        turnStart(T0),
        { type: 'shell.exec', at: T0 + 1000, ok: false, meta: { program: 'pnpm', sub: 'build' } },
        turnStart(T0 + 2000),
        { type: 'shell.exec', at: T0 + 3000, ok: true, meta: { program: 'pnpm', sub: 'build' } },
        turnStart(T0 + 4000),
      ],
    });
    expect(detectFixes(loadSlice(db, sid, { accHome: dir })!)).toHaveLength(0);
  });

  it('reads metadata only when the repo keeps no content', () => {
    const { id: sid } = fixSession({ contentOn: false });
    const slice = loadSlice(db, sid, { accHome: dir })!;
    expect(slice.content).toBe('off');
    expect(slice.actions.some((action) => action.kind === 'prompt')).toBe(false);
    const [fix] = detectFixes(slice);
    expect(fix!.text).toContain('`pnpm test` failed');
    expect(fix!.text).not.toContain('TypeError');
  });

  it('compares commands without the cd prefix and trailing pipes', () => {
    expect(normalizeCommand('cd /a/b && pnpm   test 2>&1 | tail -n 20')).toBe('pnpm test');
    expect(normalizeCommand("cd 'x y' ; npm run build")).toBe('npm run build');
  });
});

describe('rule tier: remember and facts', () => {
  it('turns "ghi nhớ …" and "remember …" in a prompt into user memories, and skips <private> text', () => {
    const { id: sid } = session({
      events: [turnStart(T0), turnStart(T0 + 1000), turnStart(T0 + 2000)],
      content: [
        { at: T0, kind: 'prompt', text: 'Ok ghi nhớ: dự án này dùng pnpm, không dùng npm.', event: 0 },
        { at: T0 + 1000, kind: 'prompt', text: 'Please remember that releases are cut from main only. <private>remember my password is x</private>', event: 1 },
        { at: T0 + 2000, kind: 'prompt', text: 'Do you remember how the cache works?', event: 2 },
      ],
    });
    const found = detectExplicit(loadSlice(db, sid, { accHome: dir })!);
    expect(found.map((item) => item.text)).toEqual(['dự án này dùng pnpm, không dùng npm', 'releases are cut from main only']);
    expect(found.every((item) => item.method === 'user' && item.evidence === 'explicit')).toBe(true);
    extractSession(db, sid, ctxOf(undefined, { llm: 'off' }));
    const stored = memories().filter((memory) => memory.originMethod === 'user');
    expect(stored).toHaveLength(2);
    expect(stored.every((memory) => memory.status === 'active' && memory.confidence === 1)).toBe(true);
  });

  it('stores facts from the project profile once and edits them when the repo changes', () => {
    const repo = path.join(dir, 'repo-a');
    writeFileSync(
      path.join(repo, 'package.json'),
      JSON.stringify({ name: 'a', scripts: { build: 'tsc', test: 'vitest run' }, dependencies: { next: '15.0.0' } })
    );
    expect(storeFacts(db, 'repo-a', NOW).created).toBeGreaterThanOrEqual(1);
    expect(storeFacts(db, 'repo-a', NOW)).toEqual({ created: 0, updated: 0 });
    const before = memories().filter((memory) => memory.type === 'fact');
    expect(before.every((memory) => memory.status === 'active' && memory.originMethod === 'auto-rule')).toBe(true);
    expect(before.some((memory) => memory.text.startsWith('Commands of repo-a:') && memory.text.includes('vitest run'))).toBe(true);
    writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'a', scripts: { build: 'tsc', test: 'jest' }, dependencies: { next: '15.0.0' } }));
    const again = storeFacts(db, 'repo-a', NOW + 1000);
    expect(again.updated).toBe(1);
    expect(memories().filter((memory) => memory.text.startsWith('Commands of repo-a:'))).toHaveLength(1);
  });
});

/* ------------------------------------------------------------------ trigger and idempotence */

describe('rule tier: corrections', () => {
  const corrections = () => listCorrections(db, { limit: 50 });

  it('finds prompts that start with a correction marker, with and without a wrong -> right split', () => {
    const { id: sid } = session({
      events: [turnStart(T0), turnStart(T0 + 1000), turnStart(T0 + 2000), turnStart(T0 + 3000), turnStart(T0 + 4000)],
      content: [
        { at: T0, kind: 'prompt', text: '/correct used npm install -> use pnpm install', event: 0 },
        { at: T0 + 1000, kind: 'prompt', text: 'Sửa lại: hash the file after converting CRLF to LF', event: 1 },
        { at: T0 + 2000, kind: 'prompt', text: 'sai rồi, test phải nằm cạnh file nguồn', event: 2 },
        { at: T0 + 3000, kind: 'prompt', text: '/mcp__agent-control-center__correct do not use any', event: 3 },
        { at: T0 + 4000, kind: 'prompt', text: 'That was not a correction: you were right', event: 4 },
      ],
    });
    const found = detectCorrections(loadSlice(db, sid, { accHome: dir })!);
    expect(found.map((item) => [item.wrong, item.right])).toEqual([
      ['used npm install', 'use pnpm install'],
      ['', 'hash the file after converting CRLF to LF'],
      ['', 'test phải nằm cạnh file nguồn'],
      ['', 'do not use any'],
    ]);
    extractSession(db, sid, ctxOf(undefined, { llm: 'off' }));
    expect(corrections().map((item) => item.method)).toEqual(['detected', 'detected', 'detected', 'detected']);
    expect(corrections().every((item) => item.workspaceId === 'repo-a' && item.sessionId === sid)).toBe(true);
  });

  it('ignores a marker inside a code fence and a prompt that starts with a fence', () => {
    const { id: sid } = session({
      events: [turnStart(T0), turnStart(T0 + 1000), turnStart(T0 + 2000)],
      content: [
        { at: T0, kind: 'prompt', text: '```\n/correct this is a pasted log line\n```', event: 0 },
        { at: T0 + 1000, kind: 'prompt', text: 'Here is the output:\n```\n/correct this is output\n```', event: 1 },
        { at: T0 + 2000, kind: 'prompt', text: '/correct use LF\n```\nsai rồi: code sample\n```\nand keep it short', event: 2 },
      ],
    });
    expect(detectCorrections(loadSlice(db, sid, { accHome: dir })!).map((item) => item.right)).toEqual(['use LF and keep it short']);
  });

  it('drops <private> text and secrets before storing, and finds nothing when content is off', () => {
    const { id: sid } = session({
      events: [turnStart(T0), turnStart(T0 + 1000), turnStart(T0 + 2000)],
      content: [{ at: T0, kind: 'prompt', text: `/correct never print ${FAKE_TOKEN} <private>my password is ${FAKE_PASSWORD}</private> in logs`, event: 0 }],
    });
    extractSession(db, sid, ctxOf(undefined, { llm: 'off' }));
    const [stored] = corrections();
    expect(stored!.right).toContain('in logs');
    expect(JSON.stringify(stored)).not.toContain(FAKE_TOKEN);
    expect(JSON.stringify(stored)).not.toContain(FAKE_PASSWORD);

    setContentState(db, 'repo-a', 'off');
    const off = session({ events: [turnStart(T0), turnStart(T0 + 1000), turnStart(T0 + 2000)] });
    expect(detectCorrections(loadSlice(db, off.id, { accHome: dir })!)).toEqual([]);
  });

  it('does not store a prompt twice when the agent recorded the correction itself right after it', () => {
    const { id: sid } = session({
      events: [turnStart(T0), turnStart(T0 + 1000), turnStart(T0 + 2000)],
      content: [{ at: T0, kind: 'prompt', text: '/correct commit messages use Sentence case', event: 0 }],
    });
    addCorrection(db, {
      workspaceId: 'repo-a',
      sessionId: sid,
      wrong: 'Wrote a lowercase subject',
      right: 'Use Sentence case',
      method: 'prompt',
      now: T0 + 30_000,
    });
    extractSession(db, sid, ctxOf(undefined, { llm: 'off' }));
    expect(corrections().map((item) => item.method)).toEqual(['prompt']);
  });

  it('reads a session once: a second run adds nothing', () => {
    const { id: sid } = session({
      events: [turnStart(T0), turnStart(T0 + 1000), turnStart(T0 + 2000)],
      content: [{ at: T0, kind: 'prompt', text: '/correct use pnpm', event: 0 }],
    });
    extractSession(db, sid, ctxOf(undefined, { llm: 'off' }));
    extractSession(db, sid, ctxOf(undefined, { llm: 'off' }));
    expect(corrections()).toHaveLength(1);
  });
});

/* ------------------------------------------------------------------ trigger and idempotence */

describe('when a session is read', () => {
  it('skips sessions under 3 turns and repos with memory off', () => {
    const short = session({ turns: 2, events: [turnStart(T0), turnStart(T0 + 1)] });
    expect(extractSession(db, short.id, ctxOf()).skipped).toMatch(/fewer than 3/);
    const off = fixSession();
    setMemorySetting(db, 'repo-a', 'enabled', 'off');
    expect(extractSession(db, off.id, ctxOf()).skipped).toMatch(/memory is off/);
    expect(memories()).toHaveLength(0);
    expect(pendingSessions(db, { now: NOW })).toHaveLength(0);
  });

  it('runs on an ended session, on a quiet one, and on a running one after an hour of new data', () => {
    const ended = fixSession();
    const quiet = session({ ended: false, status: 'idle', events: [turnStart(T0), turnStart(T0 + 1000), turnStart(T0 + 2000)], lastAt: T0 + 2000 });
    const busy = session({
      ended: false,
      status: 'running',
      events: [turnStart(NOW - 30 * 60_000), turnStart(NOW - 20 * 60_000), turnStart(NOW - 60_000)],
      lastAt: NOW - 60_000,
    });
    const long = session({
      ended: false,
      status: 'running',
      events: [turnStart(NOW - 2 * 3_600_000), turnStart(NOW - 3_000_000), turnStart(NOW - 60_000)],
      lastAt: NOW - 60_000,
    });
    const due = pendingSessions(db, { now: NOW, llm: false });
    const byId = new Map(due.map((item) => [item.sessionId, item.trigger]));
    expect(byId.get(ended.id)).toBe('end');
    expect(byId.get(quiet.id)).toBe('end');
    expect(byId.has(busy.id)).toBe(false);
    expect(byId.get(long.id)).toBe('hourly');
  });

  it('reads only what is new, and a second run creates no duplicates', () => {
    const { id: sid } = fixSession();
    const first = extractSession(db, sid, ctxOf(undefined, { llm: 'off' }));
    expect(first.rule?.created).toBe(1);
    const second = extractSession(db, sid, ctxOf(undefined, { llm: 'off' }));
    expect(second.rule).toBeNull();
    expect(memories().filter((memory) => memory.type === 'fix')).toHaveLength(1);
    const runs = db.$sqlite.prepare("SELECT method, status, last_event_id FROM memory_extract_runs WHERE session_id = ? AND method = 'rule'").all(sid);
    expect(runs).toHaveLength(1);
    expect(pendingSessions(db, { now: NOW, llm: false })).toHaveLength(0);
  });

  it('does not count the same evidence twice even when the cursor is lost', () => {
    const { id: sid } = fixSession();
    extractSession(db, sid, ctxOf(undefined, { llm: 'off' }));
    db.$sqlite.prepare('DELETE FROM memory_extract_runs').run();
    extractSession(db, sid, ctxOf(undefined, { llm: 'off' }));
    const fixes = memories().filter((memory) => memory.type === 'fix');
    expect(fixes).toHaveLength(1);
    expect(fixes[0]!.count).toBe(1);
    expect(listSources(db, fixes[0]!.id)).toHaveLength(1);
  });

  it('picks up only the events added after the last run', () => {
    const { id: sid } = fixSession();
    extractSession(db, sid, ctxOf(undefined, { llm: 'off' }));
    const last = db.$sqlite.prepare('SELECT MAX(seq) AS seq FROM agent_events WHERE session_id = ?').get(sid) as { seq: number };
    const extra = [
      { type: 'shell.exec', at: T0 + 10_000, ok: false, meta: { program: 'pnpm', sub: 'lint' } },
      { type: 'file.edit', at: T0 + 11_000, path: 'src/a.ts' },
      { type: 'shell.exec', at: T0 + 12_000, ok: true, meta: { program: 'pnpm', sub: 'lint' } },
    ];
    extra.forEach((event, offset) => {
      db.$sqlite
        .prepare('INSERT INTO agent_events (id, session_id, seq, ts, type, native, path, ok, meta_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(
          id('EVENT'),
          sid,
          last.seq + 1 + offset,
          new Date(event.at).toISOString(),
          event.type,
          'native',
          (event as { path?: string }).path ?? null,
          (event as { ok?: boolean }).ok === undefined ? null : (event as { ok: boolean }).ok ? 1 : 0,
          JSON.stringify(event.meta ?? {})
        );
    });
    const run = extractSession(db, sid, ctxOf(undefined, { llm: 'off' }));
    expect(run.rule?.created).toBe(1);
    expect(
      memories()
        .filter((memory) => memory.type === 'fix')
        .map((memory) => memory.text)
        .join('\n')
    ).toContain('pnpm lint');
  });
});

/* ------------------------------------------------------------------ LLM tier */

const ITEMS = JSON.stringify([
  {
    text: 'Use TanStack Query for client state in the shop and add no Redux.',
    type: 'decision',
    scope_hint: 'global',
    entities: ['TanStack Query'],
    evidence_turns: [1],
    confidence: 0.95,
  },
  {
    text: 'Apollo hydration errors went away after wrapping the provider in a client component.',
    type: 'fix',
    scope_hint: 'repo',
    entities: [],
    evidence_turns: [2],
    confidence: 0.9,
  },
]);

function promptSession(
  workspace = 'repo-a',
  target = 'kiro',
  text = 'Why does hydration fail with Apollo? Decide how we handle client state.'
): { id: string; events: string[] } {
  return session({
    target,
    workspace,
    events: [turnStart(T0), { type: 'agent.reply', at: T0 + 500 }, turnStart(T0 + 1000), turnStart(T0 + 2000)],
    content: [
      { at: T0, kind: 'prompt', text, event: 0 },
      { at: T0 + 1000, kind: 'prompt', text: 'We decided on TanStack Query, no Redux.', event: 2 },
    ],
  });
}

describe('LLM tier', () => {
  it('uses the CLI of the tool of the session, from an empty folder outside the repo', () => {
    const kiro = promptSession('repo-a', 'kiro');
    const cursor = promptSession('repo-b', 'cursor');
    const fake = fakeRunner([ITEMS, ITEMS]);
    const ctx = ctxOf(fake.runner);
    extractSession(db, kiro.id, ctx);
    extractSession(db, cursor.id, ctx);
    const calls = llmCalls(fake.calls);
    expect(calls).toHaveLength(2);
    expect(calls[0]!.command).toBe('kiro-cli');
    expect(calls[0]!.args.slice(0, 5)).toEqual(['chat', '--no-interactive', '--trust-tools=', '--wrap', 'never']);
    expect(calls[1]!.command).toBe('cursor-agent');
    expect(calls[1]!.args.slice(0, 4)).toEqual(['-p', '--mode', 'ask', '--trust']);
    for (const call of calls) {
      expect(call.cwd.startsWith(tmpdir()) || call.cwd.startsWith(path.dirname(tmpdir()))).toBe(true);
      expect(call.cwd).not.toContain('repo-');
    }
  });

  it('stores LLM items as pending with a confidence of at most 0.7, source llm and the evidence turn', () => {
    const { id: sid } = promptSession();
    const fake = fakeRunner([ITEMS]);
    const run = extractSession(db, sid, ctxOf(fake.runner, { llm: 'auto' }));
    expect(run.llm).toMatchObject({ status: 'ok', provider: 'kiro', created: 2 });
    const stored = memories().filter((memory) => memory.originMethod === 'llm');
    expect(stored).toHaveLength(2);
    for (const memory of stored) {
      expect(memory.status).toBe('pending');
      expect(memory.confidence).toBeLessThanOrEqual(0.7);
    }
    const decision = stored.find((memory) => memory.type === 'decision')!;
    expect(decision.scope).toBe('global');
    expect(decision.originWorkspace).toBe('repo-a');
    expect(listSources(db, decision.id)[0]).toMatchObject({ sessionId: sid, turnIndex: 1, method: 'llm' });
    const run1 = db.$sqlite.prepare("SELECT status, tool, items, input_bytes FROM memory_extract_runs WHERE method = 'llm'").get() as {
      status: string;
      tool: string;
      items: number;
      input_bytes: number;
    };
    expect(run1).toMatchObject({ status: 'ok', tool: 'kiro', items: 2 });
    expect(run1.input_bytes).toBeGreaterThan(0);
  });

  it('turns a pending memory active when a second session meets it again', () => {
    const one = promptSession('repo-a');
    const two = promptSession('repo-a', 'kiro', 'Again: which state library do we use for the client?');
    const fake = fakeRunner([ITEMS, ITEMS]);
    const ctx = ctxOf(fake.runner);
    extractSession(db, one.id, ctx);
    expect(memories().every((memory) => memory.status === 'pending')).toBe(true);
    extractSession(db, two.id, ctx);
    const stored = memories().filter((memory) => memory.originMethod === 'llm');
    expect(stored).toHaveLength(2);
    expect(stored.every((memory) => memory.status === 'active' && memory.count === 2)).toBe(true);
  });

  it('keeps secrets, emails, the home folder and <private> text out of what the CLI is sent', () => {
    const home = homedir();
    const { id: sid } = session({
      events: [turnStart(T0), turnStart(T0 + 1000), turnStart(T0 + 2000)],
      content: [
        {
          at: T0,
          kind: 'prompt',
          text: `Deploy with token ${FAKE_TOKEN} and password=${FAKE_PASSWORD}; mail me at dev@example.com. <private>the vault code is 4711</private> ${home}/secret/file.ts`,
          event: 0,
        },
        {
          at: T0 + 1000,
          kind: 'tool',
          tool: 'shell',
          command: `curl -H "Authorization: Bearer abcdefghijklmnop123456" https://x.test`,
          output: 'exit status: 1\nerror: 401',
          event: 1,
        },
        { at: T0 + 2000, kind: 'prompt', text: 'next', event: 2 },
      ],
    });
    const fake = fakeRunner(['[]']);
    extractSession(db, sid, ctxOf(fake.runner));
    const sent = llmCalls(fake.calls)[0]!.args.join('\n');
    expect(sent).toContain('SESSION EXCERPT');
    for (const secret of [FAKE_TOKEN, FAKE_PASSWORD, 'dev@example.com', 'vault code', '4711', 'abcdefghijklmnop123456']) expect(sent).not.toContain(secret);
    expect(sent).not.toContain(home);
  });

  it('keeps the excerpt within 8 KB and ranks prompts above replies', () => {
    const actions = Array.from({ length: 80 }, (_, index) => ({
      kind: 'reply' as const,
      ts: index,
      turn: index,
      eventId: null,
      text: `reply ${index} ${'x'.repeat(240)}`,
    }));
    const prompt = { kind: 'prompt' as const, ts: 1000, turn: 5, eventId: null, text: 'KEEP THIS PROMPT' };
    const excerpt = buildExcerpt({
      session: { id: 's' } as never,
      content: 'on',
      actions: [...actions, prompt],
      lastEventId: null,
      firstEventAt: 0,
      lastEventAtMs: 0,
      eventCount: 1,
    });
    expect(excerpt.bytes).toBeLessThanOrEqual(8 * 1024);
    expect(excerpt.text).toContain('KEEP THIS PROMPT');
    expect(buildPrompt(excerpt, { repo: 'r', tool: 'kiro' })).toContain('JSON array');
  });

  it('does nothing without prompts: a repo with content off stays on the rule tier', () => {
    const { id: sid } = fixSession({ contentOn: false });
    const fake = fakeRunner([ITEMS]);
    const run = extractSession(db, sid, ctxOf(fake.runner));
    expect(run.llm?.status).toBe('none');
    expect(llmCalls(fake.calls)).toHaveLength(0);
    expect(run.rule?.created).toBe(1);
  });

  it('stays on the rule tier when the CLI is missing or not logged in, and does not retry at once', () => {
    const { id: sid } = fixSession();
    const missing: Runner = () => ({ status: null, stdout: '', stderr: '', error: 'not installed' });
    const run = extractSession(db, sid, ctxOf(missing));
    expect(run.rule?.created).toBe(1);
    expect(run.llm).toMatchObject({ status: 'unavailable' });
    expect(run.llm?.error).toMatch(/not installed/);
    expect(providerAvailable('cursor', fakeRunner([], false).runner).ready).toBe(false);
    expect(providerAvailable('kiro', fakeRunner([], true).runner)).toEqual({ ready: true });
    const again = extractSession(db, sid, ctxOf(missing));
    expect(again.llm?.status).toBe('backoff');
  });

  it('honours the setting: off, or a forced provider', () => {
    const a = promptSession('repo-a', 'kiro');
    setMemorySetting(db, 'repo-a', 'llm_provider', 'off');
    const fake = fakeRunner([ITEMS]);
    expect(extractSession(db, a.id, ctxOf(fake.runner)).llm).toBeNull();
    expect(llmCalls(fake.calls)).toHaveLength(0);
    const b = promptSession('repo-b', 'cursor');
    setMemorySetting(db, 'repo-b', 'llm_provider', 'kiro');
    extractSession(db, b.id, ctxOf(fake.runner));
    expect(llmCalls(fake.calls)[0]!.command).toBe('kiro-cli');
  });

  it('stops at the daily limit of each tool and records the calls', () => {
    setMemorySetting(db, '*', 'daily_llm_limit', 2);
    const fake = fakeRunner(['[]', '[]', '[]', '[]']);
    const ctx = ctxOf(fake.runner);
    const results = [promptSession(), promptSession(), promptSession()].map((one) => extractSession(db, one.id, ctx).llm?.status);
    expect(results).toEqual(['ok', 'ok', 'limit']);
    expect(llmCalls(fake.calls)).toHaveLength(2);
    expect(llmCallsToday(db, 'kiro', NOW)).toBe(2);
    expect(llmCallsToday(db, 'cursor', NOW)).toBe(0);
    const cursorRun = extractSession(db, promptSession('repo-b', 'cursor').id, ctx).llm;
    expect(cursorRun?.status).toBe('ok');
  });

  it('honours the cap of one invocation, so a few real calls can be spent on purpose', () => {
    const fake = fakeRunner(['[]', '[]', '[]']);
    const ctx = ctxOf(fake.runner, { llmCaps: { cursor: 1 } });
    const statuses = [promptSession('repo-a', 'cursor'), promptSession('repo-a', 'cursor')].map((one) => extractSession(db, one.id, ctx).llm?.status);
    expect(statuses).toEqual(['ok', 'capped']);
  });

  it('records a bad answer as an error, keeps the cursor and the rule results', () => {
    const { id: sid } = promptSession();
    const fake = fakeRunner(['sorry, I cannot do that']);
    const run = extractSession(db, sid, ctxOf(fake.runner));
    expect(run.llm?.status).toBe('error');
    const row = db.$sqlite.prepare("SELECT status, error, last_event_id FROM memory_extract_runs WHERE method = 'llm'").get() as {
      status: string;
      error: string;
      last_event_id: string | null;
    };
    expect(row.status).toBe('error');
    expect(row.error).toMatch(/JSON array/);
    expect(row.last_event_id).toBeNull();
    expect(llmCallsToday(db, 'kiro', NOW)).toBe(1);
  });
});

describe('parseItems', () => {
  it('reads an array wrapped in fences, ANSI codes and prose, with trailing commas', () => {
    const answer = `\u001b[32mHere you go\u001b[0m\n\`\`\`json\n[{"text":"Use pnpm.","type":"convention","scope_hint":"repo","entities":["pnpm"],"evidence_turns":[1],"confidence":0.9,},]\n\`\`\``;
    const parsed = parseItems(answer);
    expect(parsed.error).toBeUndefined();
    expect(parsed.items).toEqual([{ text: 'Use pnpm.', type: 'convention', scope: 'repo', entities: ['pnpm'], turns: [1], confidence: 0.7 }]);
  });

  it('drops items that fail the schema and keeps at most 8', () => {
    const many = Array.from({ length: 12 }, (_, index) => ({
      text: `Memory number ${index}`,
      type: 'fact',
      scope_hint: 'repo',
      entities: [],
      evidence_turns: [],
      confidence: 0.4,
    }));
    const bad = [{ text: '', type: 'fact' }, { text: 'x'.repeat(301), type: 'fact' }, { text: 'ok text', type: 'secret' }, null, 'string'];
    const parsed = parseItems(JSON.stringify([...bad, ...many]));
    expect(parsed.items).toHaveLength(8);
    expect(parsed.dropped).toBe(5);
    expect(parseItems('no array here').error).toMatch(/no JSON array/);
    expect(parseItems('[1, 2').error).toBeDefined();
    expect(parseItems('{"a": 1}').error).toBeDefined();
  });
});

/* ------------------------------------------------------------------ duplicates and contradictions */

function add(text: string, extra: Partial<Parameters<typeof addMemory>[1]> = {}): MemoryRow {
  return addMemoryChecked(db, { text, type: 'decision', scope: 'repo', workspace: 'repo-a', method: 'user', now: NOW, ...extra }).memory;
}

describe('contradictions', () => {
  it('spots opposite polarity on the same subject, in English and Vietnamese', () => {
    expect(contradicts('Use TanStack Query for client state', 'Do not use TanStack Query for client state')).toBe(true);
    expect(contradicts('Dùng Redux cho state', 'Không dùng Redux')).toBe(true);
    expect(contradicts('Enable strict mode in tsconfig', 'Disable strict mode in tsconfig')).toBe(true);
    expect(contradicts('Bật cache cho API', 'Tắt cache cho API')).toBe(true);
    expect(contradicts('Use pnpm for installs', 'Use pnpm for scripts')).toBe(false);
    expect(contradicts('Use pnpm', 'Do not use Redux')).toBe(false);
    expect(contradicts('Do not use npm', 'Never use yarn')).toBe(false);
  });

  it('holds a contradicting memory as pending with a conflict, without touching the old one', () => {
    const old = add('Use TanStack Query for client state');
    const next = add('Do not use TanStack Query for client state, switch to Zustand');
    expect(getMemory(db, old.id)!.status).toBe('active');
    expect(next).toMatchObject({ status: 'pending', conflict: true });
    const [pair] = listOpenConflicts(db);
    expect(pair).toMatchObject({ kind: 'contradiction' });
    expect(pair!.newer.id).toBe(next.id);
    expect(pair!.older.id).toBe(old.id);
  });

  it('supersedes the old memory only when a person approves the new one', () => {
    const old = add('Use TanStack Query for client state');
    const next = add('Do not use TanStack Query for client state');
    approveMemory(db, next.id);
    expect(getMemory(db, old.id)).toMatchObject({ status: 'superseded', supersededBy: next.id });
    expect(getMemory(db, next.id)).toMatchObject({ status: 'active', conflict: false });
    expect(listOpenConflicts(db)).toHaveLength(0);
    const versions = db.$sqlite.prepare('SELECT COUNT(*) AS n FROM memory_versions WHERE memory_id = ?').get(old.id) as { n: number };
    expect(versions.n).toBe(2);
  });

  it('can keep both, keep the old one, or merge from the review queue', () => {
    const a = add('Use TanStack Query for client state');
    const b = add('Do not use TanStack Query for client state');
    resolveConflict(db, listOpenConflicts(db)[0]!.id, 'keep-both', NOW);
    expect(getMemory(db, a.id)!.status).toBe('active');
    expect(getMemory(db, b.id)).toMatchObject({ status: 'active', conflict: false });
    const c = add('Use Redux for client state', { workspace: 'repo-b' });
    const d = add('Never use Redux for client state', { workspace: 'repo-b' });
    expect(d.conflict).toBe(true);
    resolveConflict(db, listOpenConflicts(db)[0]!.id, 'keep-old', NOW);
    expect(getMemory(db, d.id)!.status).toBe('archived');
    expect(getMemory(db, c.id)!.status).toBe('active');
  });

  it('does not compare a repo memory with the repo memories of another repo', () => {
    add('Use TanStack Query for client state', { workspace: 'repo-a' });
    const other = add('Do not use TanStack Query for client state', { workspace: 'repo-b' });
    expect(other.conflict).toBe(false);
    // A global memory is visible everywhere, so it is compared with the memories of every repo.
    const global = add('Use TanStack Query for client state', { scope: 'global', workspace: 'repo-a', type: 'convention' });
    expect(global).toMatchObject({ status: 'pending', conflict: true });
  });
});

describe('near duplicates and unclear pairs', () => {
  it('folds an almost identical memory into the old one', () => {
    const a = add('Run the database migration before starting the dev server', { type: 'convention' });
    const b = addMemoryChecked(db, {
      text: 'Run the database migration before starting the dev server.',
      type: 'convention',
      scope: 'repo',
      workspace: 'repo-a',
      method: 'agent',
    });
    expect(b.action).toBe('merged');
    expect(b.memory.id).toBe(a.id);
    expect(getMemory(db, a.id)!.count).toBe(2);
  });

  it('puts related but unclear pairs in the needs-review queue when no LLM is there', () => {
    add('Apollo hydration errors are fixed by wrapping the provider in a client component', { type: 'fix' });
    const checked = addMemoryChecked(db, {
      text: 'Hydration mismatch with Apollo provider needs a client component wrapper at the layout level',
      type: 'fix',
      scope: 'repo',
      workspace: 'repo-a',
      method: 'agent',
      now: NOW,
    });
    expect(checked.review).toBe(1);
    expect(checked.memory.conflict).toBe(false);
    expect(listOpenConflicts(db)).toMatchObject([{ kind: 'review' }]);
  });

  it('applies the judge verdicts: duplicate folds, supplement keeps both, replace holds, unrelated closes', () => {
    const old = add('Apollo hydration errors are fixed by wrapping the provider in a client component', { type: 'fix' });
    const fresh = add('Keep Apollo hydration safe: the provider must live in a client component wrapper', { type: 'fix' });
    const pair = (n: MemoryRow, o: MemoryRow) => ({ newId: n.id, oldId: o.id, newText: n.text, oldText: o.text });
    settlePair(db, pair(fresh, old), 'supplement', NOW);
    expect(listOpenConflicts(db)).toHaveLength(0);
    expect(getMemory(db, fresh.id)!.status).toBe('active');
    const a = add('Cache the product list for five minutes at the edge', { type: 'decision' });
    const b = add('Product list responses are cached by the CDN edge for five minutes', { type: 'decision' });
    expect(a.id).not.toBe(b.id);
    settlePair(db, pair(b, a), 'duplicate', NOW);
    expect(getMemory(db, b.id)).toMatchObject({ status: 'superseded', supersededBy: a.id });
    expect(getMemory(db, a.id)!.status).toBe('active');
    const c = add('Deploy previews run on every pull request and use the staging database', { type: 'convention' });
    const d = add('Deploy previews are disabled for pull requests from forks and use the staging database', { type: 'convention' });
    settlePair(db, pair(d, c), 'replace', NOW);
    expect(getMemory(db, d.id)).toMatchObject({ status: 'pending', conflict: true });
    expect(listOpenConflicts(db).some((item) => item.newer.id === d.id && item.kind === 'replace')).toBe(true);
    approveMemory(db, d.id);
    expect(getMemory(db, c.id)!.status).toBe('superseded');
  });

  it('asks the LLM about unclear pairs of a run and applies the answer, and queues them when the limit is reached', () => {
    add('Apollo hydration errors are fixed by wrapping the provider in a client component', { type: 'fix' });
    const sess = promptSession();
    const answer = JSON.stringify([
      {
        text: 'Hydration mismatch with Apollo provider needs a client component wrapper at the layout level',
        type: 'fix',
        scope_hint: 'repo',
        entities: [],
        evidence_turns: [1],
        confidence: 0.5,
      },
    ]);
    const fake = fakeRunner([answer, '[{"pair": 1, "verdict": "supplement"}]']);
    const run = extractSession(db, sess.id, ctxOf(fake.runner));
    expect(run.llm?.status).toBe('ok');
    expect(llmCalls(fake.calls)).toHaveLength(2);
    expect(listOpenConflicts(db)).toHaveLength(0);
    expect(db.$sqlite.prepare("SELECT verdict FROM memory_conflicts WHERE kind = 'review'").all()).toMatchObject([{ verdict: 'supplement' }]);

    setMemorySetting(db, '*', 'daily_llm_limit', 2);
    add('Seller center uploads go through the presigned URL flow and never through the API server', { type: 'convention' });
    const limited = addMemoryChecked(db, {
      text: 'Seller center uploads use the presigned URL flow, never the API server',
      type: 'convention',
      scope: 'repo',
      workspace: 'repo-a',
      method: 'agent',
      now: NOW,
    });
    expect(limited.review).toBe(1);
    expect(listOpenConflicts(db)).toMatchObject([{ kind: 'review' }]);
  });

  it('parses verdicts leniently', () => {
    expect(parseVerdicts('```json\n[{"pair":1,"verdict":"replace"},{"pair":3,"verdict":"unrelated"},{"pair":2,"verdict":"maybe"},]\n```', 3)).toEqual([
      'replace',
      null,
      'unrelated',
    ]);
    expect(parseVerdicts('nothing', 2)).toEqual([null, null]);
  });

  it('does not scan a memory again for a pair it already settled', () => {
    const a = add('Apollo hydration errors are fixed by wrapping the provider in a client component', { type: 'fix' });
    const b = add('Hydration mismatch with Apollo provider needs a client component wrapper at the layout level', { type: 'fix' });
    expect(scanNewMemory(db, b.id).ambiguous).toHaveLength(0);
    expect(listOpenConflicts(db).filter((item) => item.older.id === a.id || item.newer.id === a.id)).toHaveLength(1);
  });
});

/* ------------------------------------------------------------------ fading, archive, stale, purge */

describe('fading', () => {
  it('computes strength as exp(-days / 365) for fixes and lessons', () => {
    expect(strengthAfter(0, 0)).toBe(1);
    expect(strengthAfter(0, 365 * DAY)).toBeCloseTo(Math.exp(-1), 10);
    expect(strengthAfter(0, 730 * DAY)).toBeCloseTo(Math.exp(-2), 10);
    expect(strengthAfter(NOW, NOW - DAY)).toBe(1);
  });

  it('fades fix and lesson, leaves decision, convention, fact and pinned memories alone, and archives under 0.1', () => {
    const past = (days: number) => NOW - days * DAY;
    const fix = add('Fix: restart the dev server after changing next.config.js', { type: 'fix', now: past(365) });
    const lesson = add('Lesson: always run the type check before opening a pull request', { type: 'lesson', now: past(100) });
    const old = add('Lesson: the ancient Webpack 4 build needs Node 14 to run at all', { type: 'lesson', now: past(900) });
    const decision = add('Decision: ship the checkout behind a feature flag first', { type: 'decision', now: past(900) });
    const convention = add('Convention: use kebab-case file names for components', { type: 'convention', now: past(900) });
    const fact = add('Fact: the order API lives at the commerce gateway service', { type: 'fact', now: past(900) });
    const pinned = add('Lesson: pinned lesson about cache keys must outlive time', { type: 'lesson', now: past(900) });
    pinMemory(db, pinned.id, true);
    const result = decayMemories(db, NOW);
    expect(result.archived).toBe(1);
    expect(getMemory(db, fix.id)!.strength).toBeCloseTo(Math.exp(-1), 3);
    expect(getMemory(db, lesson.id)!.strength).toBeCloseTo(Math.exp(-100 / 365), 3);
    expect(getMemory(db, old.id)).toMatchObject({ status: 'archived' });
    expect(getMemory(db, old.id)!.strength).toBeLessThan(ARCHIVE_BELOW);
    for (const memory of [decision, convention, fact, pinned]) {
      expect(getMemory(db, memory.id)).toMatchObject({ status: 'active', strength: 1 });
    }
    // Nothing is ever deleted by fading.
    expect(db.$sqlite.prepare('SELECT COUNT(*) AS n FROM memories').get()).toMatchObject({ n: 7 });
  });

  it('restarts the clock when a memory is used', () => {
    const fix = add('Fix: restart the dev server after changing next.config.js', { type: 'fix', now: NOW - 700 * DAY });
    recordRecalls(db, [{ memoryId: fix.id, path: 'mcp-search' }], NOW - DAY);
    decayMemories(db, NOW);
    expect(getMemory(db, fix.id)).toMatchObject({ status: 'active' });
    expect(getMemory(db, fix.id)!.strength).toBeGreaterThan(0.99);
  });
});

describe('pending memories', () => {
  it('are archived after 14 days without a touch, never earlier, and never deleted', () => {
    const idle = addMemory(db, {
      text: 'Prefer server components for product pages',
      type: 'decision',
      scope: 'repo',
      workspace: 'repo-a',
      method: 'llm',
      status: 'pending',
      now: NOW - 15 * DAY,
    });
    const fresh = addMemory(db, {
      text: 'Keep the cart state in the URL for sharing',
      type: 'decision',
      scope: 'repo',
      workspace: 'repo-a',
      method: 'llm',
      status: 'pending',
      now: NOW - 13 * DAY,
    });
    const used = addMemory(db, {
      text: 'Use edge caching for the home page hero',
      type: 'decision',
      scope: 'repo',
      workspace: 'repo-a',
      method: 'llm',
      status: 'pending',
      now: NOW - 30 * DAY,
    });
    recordRecalls(db, [{ memoryId: used.memory.id, path: 'hook-start' }], NOW - 2 * DAY);
    expect(archiveStalePending(db, NOW)).toBe(1);
    expect(getMemory(db, idle.memory.id)!.status).toBe('archived');
    expect(getMemory(db, fresh.memory.id)!.status).toBe('pending');
    expect(getMemory(db, used.memory.id)!.status).toBe('pending');
  });
});

describe('stale memories', () => {
  it('finds paths in a text and marks the memory when they are gone, until a person confirms it', () => {
    expect(pathsIn('See packages/db/src/store.ts and docs/spec.md, not client/server or and/or.')).toEqual(['packages/db/src/store.ts', 'docs/spec.md']);
    const repo = path.join(dir, 'repo-a');
    mkdirSync(path.join(repo, 'src'), { recursive: true });
    writeFileSync(path.join(repo, 'src', 'live.ts'), '');
    const gone = add('The retry logic lives in src/gone.ts', { type: 'fact', now: NOW - DAY });
    const here = add('The retry logic lives in src/live.ts', { type: 'fact', now: NOW - DAY });
    expect(detectStale(db, NOW)).toEqual({ marked: 1, cleared: 0 });
    expect(getMemory(db, gone.id)!.stale).toBe(true);
    expect(getMemory(db, here.id)!.stale).toBe(false);
    writeFileSync(path.join(repo, 'src', 'gone.ts'), '');
    expect(detectStale(db, NOW)).toEqual({ marked: 0, cleared: 1 });
  });

  it('does not flag a memory again after a person said it is still true', async () => {
    const { acknowledgeStale } = await import('../store.js');
    const gone = add('The retry logic lives in src/gone.ts', { type: 'fact', now: NOW - DAY });
    detectStale(db, NOW);
    acknowledgeStale(db, gone.id, { now: NOW + 1000 });
    expect(detectStale(db, NOW + 2000)).toEqual({ marked: 0, cleared: 0 });
    expect(getMemory(db, gone.id)!.stale).toBe(false);
  });
});

describe('daily maintenance', () => {
  it('purges forgotten memories after 30 days, runs once a day and writes a stamp', async () => {
    const { forgetMemory } = await import('../store.js');
    const gone = add('Temporary note about the old CDN setup', { type: 'fact', now: NOW - 40 * DAY });
    forgetMemory(db, gone.id, { now: NOW - 31 * DAY });
    const kept = add('Temporary note about the new CDN setup', { type: 'fact', now: NOW - 40 * DAY });
    forgetMemory(db, kept.id, { now: NOW - 5 * DAY });
    const first = maintainIfDue(db, dir, NOW);
    expect(first?.purged.memories).toBe(1);
    expect(getMemory(db, gone.id)).toBeNull();
    expect(getMemory(db, kept.id)!.status).toBe('forgotten');
    expect(maintainIfDue(db, dir, NOW + 3_600_000)).toBeNull();
    expect(maintainIfDue(db, dir, NOW + 25 * 3_600_000)).not.toBeNull();
    expect(runMaintenance(db, NOW).archivedPending).toBe(0);
  });
});

/* ------------------------------------------------------------------ batches, lock */

describe('runs in the background', () => {
  it('runs every due session once, newest first, and then has nothing left', () => {
    const a = fixSession();
    const b = fixSession({ workspace: 'repo-b' });
    const first = runPending(db, { accHome: dir, now: NOW, llm: 'off' });
    expect(first.sessions).toBe(2);
    expect(first.runs.map((run) => run.sessionId).sort()).toEqual([a.id, b.id].sort());
    expect(runPending(db, { accHome: dir, now: NOW, llm: 'off' }).sessions).toBe(0);
  });

  it('is single-flight: a second process does not start while one holds the lock', () => {
    const result = withExtractLock(dir, () => {
      expect(extractRunning(dir)).toBe(true);
      return withExtractLock(dir, () => 'second');
    });
    expect(result).toBeNull();
    expect(extractRunning(dir)).toBe(false);
    expect(withExtractLock(dir, () => 'free')).toBe('free');
  });

  it('takes over a lock left by a crashed process', () => {
    writeFileSync(path.join(dir, 'memory-extract.run'), '999999999\nold\n');
    expect(withExtractLock(dir, () => 'taken')).toBe('taken');
  });
});

describe('backfill', () => {
  it('reads old sessions newest first: rules for all, the LLM only within the cap', () => {
    const old = promptSession('repo-a', 'cursor');
    const recent = promptSession('repo-a', 'cursor');
    const ancient = session({
      turns: 5,
      events: [turnStart(NOW - 60 * DAY), turnStart(NOW - 60 * DAY + 1000), turnStart(NOW - 60 * DAY + 2000)],
      lastAt: NOW - 60 * DAY,
    });
    db.$sqlite.prepare('UPDATE agent_sessions SET last_event_at = ? WHERE id = ?').run(new Date(NOW - 2 * DAY).toISOString(), old.id);
    const fake = fakeRunner([ITEMS, ITEMS]);
    const result = backfill(db, { accHome: dir, now: NOW, days: 30, runner: fake.runner, llmCaps: { cursor: 1 } });
    expect(result.sessions).toBe(2);
    expect(result.runs.some((run) => run.sessionId === ancient.id)).toBe(false);
    expect(result.llm.calls).toBe(1);
    expect(result.llm.limited).toBe(1);
    expect(llmCalls(fake.calls)).toHaveLength(1);
    // The one real call went to the newest session.
    const done = db.$sqlite.prepare("SELECT session_id FROM memory_extract_runs WHERE method = 'llm' AND status = 'ok'").all() as { session_id: string }[];
    expect(done.map((row) => row.session_id)).toEqual([recent.id]);
  });
});
