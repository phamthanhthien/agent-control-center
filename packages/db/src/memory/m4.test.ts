import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase, type AccDatabase } from '../index.js';
import {
  MemoryError,
  PROMOTE_MIN_SESSIONS,
  addMemory,
  dismissPromotion,
  getMemory,
  getPromotion,
  listPromotionSuggestions,
  listUnassignedFolders,
  memoryDoctor,
  pendingSessions,
  readGraphMap,
  recordPromotion,
  recordRecalls,
  setPromotionDraftOn,
  archiveMemory,
  registerUnassignedFolder,
  scanAndStoreGraph,
} from './index.js';

const fixtures = path.join(import.meta.dirname, '..', '..', '..', 'core', 'src', 'memory', 'graph', '__fixtures__');
let dir: string;
let db: AccDatabase;

function session(id: string, workspace: string, options: { turns?: number; folder?: string | null } = {}): void {
  db.$sqlite
    .prepare(
      `INSERT INTO agent_sessions (id, target_id, native_id, inferred, surface, workspace_id, machine_id, member_id, started_at, last_event_at, status, turns, source, origin_path, imported_at)
       VALUES (?, 'kiro', ?, 0, 'cli', ?, 'm', 'me', ?, ?, 'ended', ?, 'import', ?, ?)`
    )
    .run(id, id, workspace, new Date().toISOString(), new Date().toISOString(), options.turns ?? 4, options.folder ?? null, new Date().toISOString());
  db.$sqlite
    .prepare("INSERT INTO agent_events (id, session_id, seq, ts, type, native) VALUES (?, ?, 1, ?, 'turn.start', 'x')")
    .run(`${id}-e1`, id, new Date().toISOString());
}

function register(id: string, folder: string): void {
  db.$sqlite
    .prepare("INSERT INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES (?, ?, NULL, 'local', 'hybrid', '2026-11-27T00:00:00Z')")
    .run(id, folder);
}

beforeEach(() => {
  dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-memory-m4-')));
  db = openDatabase(path.join(dir, 'acc.db'));
});

afterEach(() => {
  closeDatabase(db);
  rmSync(dir, { recursive: true, force: true });
});

function seen(memoryId: string, sessions: number): void {
  for (let index = 0; index < sessions; index += 1) {
    const id = `${memoryId}-s${index}`;
    session(id, 'eshop');
    recordRecalls(db, [{ memoryId, sessionId: id, path: 'mcp-search' }]);
  }
}

describe('promotion', () => {
  it('suggests an active convention, decision or lesson seen in 3 sessions, and nothing else', () => {
    const rule = addMemory(db, { text: 'Always run pnpm lint before a commit', type: 'convention', scope: 'repo', workspace: 'eshop', method: 'user' }).memory;
    const few = addMemory(db, { text: 'Use Vitest for unit tests', type: 'decision', scope: 'repo', workspace: 'eshop', method: 'user' }).memory;
    const fact = addMemory(db, { text: 'The checkout service listens on port 4100', type: 'fact', scope: 'repo', workspace: 'eshop', method: 'user' }).memory;
    const pending = addMemory(db, {
      text: 'Name feature branches after the ticket',
      type: 'convention',
      scope: 'repo',
      workspace: 'eshop',
      method: 'llm',
      status: 'pending',
    }).memory;
    seen(rule.id, PROMOTE_MIN_SESSIONS);
    seen(few.id, PROMOTE_MIN_SESSIONS - 1);
    seen(fact.id, 5);
    // Sources do not activate a memory the way recalls do, so it stays unconfirmed.
    for (let index = 0; index < 5; index += 1) {
      session(`pend${index}`, 'eshop');
      db.$sqlite
        .prepare("INSERT INTO memory_sources (memory_id, session_id, method, expired, created_at) VALUES (?, ?, 'llm', 0, '2026-11-01T00:00:00Z')")
        .run(pending.id, `pend${index}`);
    }
    const suggestions = listPromotionSuggestions(db);
    expect(suggestions.map((item) => item.memory.id)).toEqual([rule.id]);
    expect(suggestions[0]).toMatchObject({ sessions: 3, suggested: 'rule' });
    expect(listPromotionSuggestions(db, { workspace: 'other' })).toEqual([]);
  });

  it('counts a session once however often it recalled the memory, and counts expired sources', () => {
    const lesson = addMemory(db, {
      text: 'Clear .next when the build ghosts a deleted file',
      type: 'lesson',
      scope: 'repo',
      workspace: 'eshop',
      method: 'user',
    }).memory;
    session('one', 'eshop');
    recordRecalls(db, [
      { memoryId: lesson.id, sessionId: 'one', path: 'mcp-search' },
      { memoryId: lesson.id, sessionId: 'one', path: 'resume_context' },
    ]);
    db.$sqlite
      .prepare("INSERT INTO memory_sources (memory_id, session_id, method, expired, created_at) VALUES (?, NULL, 'llm', 1, '2026-01-01T00:00:00Z')")
      .run(lesson.id);
    db.$sqlite
      .prepare("INSERT INTO memory_sources (memory_id, session_id, method, expired, created_at) VALUES (?, 'one', 'llm', 0, '2026-01-01T00:00:00Z')")
      .run(lesson.id);
    expect(listPromotionSuggestions(db)).toEqual([]);
    seen(lesson.id, 1);
    const [only] = listPromotionSuggestions(db);
    expect(only).toMatchObject({ sessions: 3, suggested: 'skill' });
  });

  it('records a promotion: the memory is linked, stays active and is not suggested again', () => {
    const memory = addMemory(db, {
      text: 'Always run pnpm lint before a commit',
      type: 'convention',
      scope: 'repo',
      workspace: 'eshop',
      method: 'user',
    }).memory;
    seen(memory.id, 3);
    const row = recordPromotion(db, memory.id, { kind: 'rule', artifactId: 'run-pnpm-lint', artifactPath: 'registry/rules/base/run-pnpm-lint.md' });
    expect(row).toMatchObject({ status: 'promoted', kind: 'rule', artifactId: 'run-pnpm-lint', sessions: 3 });
    expect(getMemory(db, memory.id)?.status).toBe('active');
    expect(listPromotionSuggestions(db)).toEqual([]);
    expect(() => recordPromotion(db, memory.id, { kind: 'skill', artifactId: 'x', artifactPath: 'y' })).toThrow(MemoryError);
  });

  it('archives the memory when the draft is switched on and restores it when it is switched off', () => {
    const memory = addMemory(db, { text: 'Prefer small pull requests', type: 'convention', scope: 'repo', workspace: 'eshop', method: 'user' }).memory;
    seen(memory.id, 3);
    recordPromotion(db, memory.id, { kind: 'rule', artifactId: 'small-prs', artifactPath: 'registry/rules/base/small-prs.md' });
    expect(setPromotionDraftOn(db, memory.id, false)).toBe('none');
    expect(setPromotionDraftOn(db, memory.id, true)).toBe('archived');
    expect(getMemory(db, memory.id)?.status).toBe('archived');
    expect(setPromotionDraftOn(db, memory.id, true)).toBe('none');
    expect(setPromotionDraftOn(db, memory.id, false)).toBe('restored');
    expect(getMemory(db, memory.id)?.status).toBe('active');
  });

  it('does not restore a memory a person archived by hand', () => {
    const memory = addMemory(db, { text: 'Name branches after tickets', type: 'convention', scope: 'repo', workspace: 'eshop', method: 'user' }).memory;
    seen(memory.id, 3);
    recordPromotion(db, memory.id, { kind: 'rule', artifactId: 'branch-names', artifactPath: 'registry/rules/base/branch-names.md' });
    archiveMemory(db, memory.id);
    expect(setPromotionDraftOn(db, memory.id, true)).toBe('none');
    expect(setPromotionDraftOn(db, memory.id, false)).toBe('none');
    expect(getMemory(db, memory.id)?.status).toBe('archived');
  });

  it('refuses a fact and a memory that is not active, and dismiss hides a suggestion', () => {
    const fact = addMemory(db, { text: 'The shop runs on Next.js 16', type: 'fact', scope: 'repo', workspace: 'eshop', method: 'user' }).memory;
    expect(() => recordPromotion(db, fact.id, { kind: 'rule', artifactId: 'a', artifactPath: 'b' })).toThrow(/Only convention/);
    const memory = addMemory(db, { text: 'Prefer small pull requests', type: 'convention', scope: 'repo', workspace: 'eshop', method: 'user' }).memory;
    seen(memory.id, 4);
    dismissPromotion(db, memory.id);
    expect(getPromotion(db, memory.id)).toMatchObject({ status: 'dismissed', kind: null });
    expect(listPromotionSuggestions(db)).toEqual([]);
    expect(getMemory(db, memory.id)?.status).toBe('active');
  });
});

describe('unassigned sessions', () => {
  it('lists origin folders with counts and registers one, moving the sessions under it', () => {
    const repo = path.join(dir, 'family-expense');
    mkdirSync(path.join(repo, '.git'), { recursive: true });
    mkdirSync(path.join(repo, 'apps', 'web'), { recursive: true });
    session('a', 'unassigned', { folder: repo });
    session('b', 'unassigned', { folder: path.join(repo, 'apps', 'web'), turns: 1 });
    session('c', 'unassigned', { folder: path.join(dir, 'gone') });
    session('d', 'unassigned', { folder: null });
    session('e', 'eshop', { folder: repo });
    const folders = listUnassignedFolders(db);
    expect(folders.map((item) => [item.folder, item.sessions, item.exists])).toEqual(
      expect.arrayContaining([
        [repo, 1, true],
        [path.join(repo, 'apps', 'web'), 1, true],
        [path.join(dir, 'gone'), 1, false],
        [null, 1, false],
      ])
    );
    expect(folders.find((item) => item.folder === repo)?.root).toBe(repo);
    // The unassigned sessions are never read for memory.
    expect(pendingSessions(db).map((item) => item.workspaceId)).not.toContain('unassigned');

    const result = registerUnassignedFolder(db, path.join(repo, 'apps', 'web'), { accHome: path.join(dir, 'home') });
    expect(result).toMatchObject({ workspace: 'family-expense', created: true, assigned: 2, queued: 1, extracted: { sessions: 1 } });
    expect(db.$sqlite.prepare('SELECT workspace_id FROM agent_sessions WHERE id IN (?, ?) ORDER BY id').all('a', 'b')).toEqual([
      { workspace_id: 'family-expense' },
      { workspace_id: 'family-expense' },
    ]);
    expect(db.$sqlite.prepare("SELECT workspace_id FROM agent_sessions WHERE id = 'c'").get()).toEqual({ workspace_id: 'unassigned' });
    // The rule tier ran at once for the session with enough turns and left the short one alone.
    expect(db.$sqlite.prepare("SELECT session_id FROM memory_extract_runs WHERE method = 'rule' ORDER BY session_id").all()).toEqual([{ session_id: 'a' }]);
    expect(() => registerUnassignedFolder(db, repo)).toThrow(/No unassigned session/);
    expect(() => registerUnassignedFolder(db, path.join(dir, 'nope'))).toThrow(/not found/);
  });

  it('reuses a registered workspace instead of adding a second one', () => {
    const repo = path.join(dir, 'shop');
    mkdirSync(path.join(repo, '.git'), { recursive: true });
    register('shop', repo);
    session('a', 'unassigned', { folder: repo });
    expect(registerUnassignedFolder(db, repo)).toMatchObject({ workspace: 'shop', created: false, assigned: 1 });
  });
});

describe('graph map', () => {
  it('returns repos, packages, libs and the memories that name them, scoped to one repo and what it shares', () => {
    cpSync(path.join(fixtures, 'turborepo'), path.join(dir, 'turborepo'), { recursive: true });
    cpSync(path.join(fixtures, 'pnpm-workspace'), path.join(dir, 'pnpm-workspace'), { recursive: true });
    register('turborepo', path.join(dir, 'turborepo'));
    register('pnpm-workspace', path.join(dir, 'pnpm-workspace'));
    const names = db.$sqlite.prepare('SELECT 1').get();
    expect(names).toBeTruthy();
    scanAndStoreGraph(db);
    const pkg = db.$sqlite.prepare("SELECT name FROM memory_entities WHERE kind = 'package' AND workspace = 'turborepo' LIMIT 1").get() as { name: string };
    addMemory(db, { text: `The ${pkg.name} package owns the shared config`, type: 'fact', scope: 'repo', workspace: 'turborepo', method: 'user' });
    scanAndStoreGraph(db);
    const all = readGraphMap(db);
    expect(new Set(all.nodes.map((node) => node.kind))).toEqual(expect.objectContaining({}));
    expect(all.nodes.some((node) => node.kind === 'repo')).toBe(true);
    expect(all.nodes.some((node) => node.kind === 'memory')).toBe(true);
    expect(all.links.some((link) => link.kind === 'mentions')).toBe(true);
    for (const link of all.links) {
      const ids = new Set(all.nodes.map((node) => node.id));
      expect(ids.has(link.src) && ids.has(link.dst)).toBe(true);
    }
    const one = readGraphMap(db, { workspace: 'turborepo' });
    expect(one.nodes.filter((node) => node.kind === 'repo' && node.workspace === 'turborepo')).toHaveLength(1);
    const capped = readGraphMap(db, { cap: 3 });
    expect(capped.nodes.filter((node) => node.kind !== 'memory')).toHaveLength(3);
    expect(capped.omitted).toBeGreaterThan(0);
  });
});

describe('memory doctor', () => {
  it('summarises counts, the queue, LLM use and the last runs', () => {
    session('due', 'eshop');
    session('free', 'unassigned', { folder: path.join(dir, 'x') });
    const memory = addMemory(db, {
      text: 'Always run pnpm lint before a commit',
      type: 'convention',
      scope: 'repo',
      workspace: 'eshop',
      method: 'user',
    }).memory;
    seen(memory.id, 3);
    db.$sqlite
      .prepare(
        "INSERT INTO memory_extract_runs (session_id, method, status, created_at, tool, workspace_id, items) VALUES ('due', 'llm', 'ok', ?, 'kiro', 'eshop', 2)"
      )
      .run(new Date().toISOString());
    const report = memoryDoctor(db);
    expect(report.counts.active).toBe(1);
    expect(report.queue).toMatchObject({ unassignedSessions: 1, unassignedFolders: 1, promotions: 1 });
    expect(report.queue.due).toBeGreaterThan(0);
    expect(report.llm.find((item) => item.provider === 'kiro')?.used).toBe(1);
    expect(report.runs.last[0]).toMatchObject({ sessionId: 'due', status: 'ok' });
    expect(report.runs.lastOkAt).not.toBeNull();
  });
});
