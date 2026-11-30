import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase, type AccDatabase } from '../index.js';
import {
  MemoryError,
  addMemory,
  applyImport,
  approveMemory,
  archiveMemory,
  deleteMemory,
  diffVersions,
  editMemory,
  exportJson,
  exportMarkdown,
  forgetMemory,
  getMemory,
  getMemoryDetail,
  listMemories,
  listRecentRecalls,
  listVersions,
  memoryCounts,
  memorySettings,
  mergeMemories,
  pinMemory,
  planImport,
  proposeDeletion,
  purgeForgotten,
  recordRecalls,
  rejectMemory,
  restoreMemory,
  restoreVersion,
  searchMemories,
  setMemorySetting,
} from './index.js';

let dir: string;
let db: AccDatabase;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'acc-memory-'));
  db = openDatabase(path.join(dir, 'acc.db'));
});

afterEach(() => {
  closeDatabase(db);
  rmSync(dir, { recursive: true, force: true });
});

const base = { type: 'fix', scope: 'repo', workspace: 'eshop' } as const;

describe('schema', () => {
  it('creates the memory tables and an FTS5 table that folds Vietnamese', () => {
    const tables = (
      db.$sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'memor%' OR name = 'project_profiles'").all() as { name: string }[]
    ).map((row) => row.name);
    for (const name of [
      'memories',
      'memory_versions',
      'memory_sources',
      'memory_recalls',
      'memory_fts',
      'memory_entities',
      'memory_edges',
      'memory_entity_links',
      'project_profiles',
      'memory_extract_runs',
      'memory_settings',
    ]) {
      expect(tables).toContain(name);
    }
    expect(tables).not.toContain('memory_vectors');
    addMemory(db, { ...base, text: 'Lỗi hydration của Apollo sửa bằng cách bọc provider' });
    expect(searchMemories(db, { query: 'loi hydration' })).toHaveLength(1);
    expect(searchMemories(db, { query: 'bọc PROVIDER' })).toHaveLength(1);
  });

  it('opens twice on the same file without error', () => {
    closeDatabase(db);
    const first = openDatabase(path.join(dir, 'acc.db'));
    db = openDatabase(path.join(dir, 'acc.db'));
    // Close the first handle too: Windows cannot delete a file that is still open.
    closeDatabase(first);
    expect(listMemories(db).total).toBe(0);
  });
});

describe('add and duplicates', () => {
  it('stores text, version 1 and the confidence of its source', () => {
    const user = addMemory(db, { ...base, text: 'Run pnpm test before pushing', method: 'user' });
    expect(user.action).toBe('created');
    expect(user.memory).toMatchObject({ status: 'active', confidence: 1, version: 1, count: 1, originMethod: 'user' });
    expect(addMemory(db, { ...base, text: 'Agent note about builds', method: 'agent' }).memory.confidence).toBe(0.9);
    expect(addMemory(db, { ...base, text: 'Imported note about lint', method: 'import' }).memory.confidence).toBe(0.8);
    expect(addMemory(db, { ...base, text: 'An LLM guess about caching', method: 'llm', confidence: 0.95 }).memory.confidence).toBe(0.7);
    expect(listVersions(db, user.memory.id)).toHaveLength(1);
  });

  it('merges the same text instead of adding it again, and lifts count and strength', () => {
    const first = addMemory(db, { ...base, text: 'Use TanStack Query for client state', method: 'agent', source: { sessionId: 's1' } });
    db.$sqlite.prepare('UPDATE memories SET strength = 0.5 WHERE id = ?').run(first.memory.id);
    const again = addMemory(db, { ...base, text: 'use  tanstack query for client state.', method: 'agent', source: { sessionId: 's2' } });
    expect(again.action).toBe('merged');
    expect(again.memory.id).toBe(first.memory.id);
    expect(again.memory.count).toBe(2);
    expect(again.memory.strength).toBeCloseTo(0.6);
    expect(again.memory.confidence).toBeCloseTo(0.95);
    expect(listMemories(db).total).toBe(1);
    expect(getMemoryDetail(db, first.memory.id)!.sources).toHaveLength(2);
  });

  it('merges a near-identical sentence of the same type but not of another type or another repo', () => {
    addMemory(db, { ...base, text: 'Run the full build with pnpm build before every single release of the app' });
    expect(addMemory(db, { ...base, text: 'Run the full build with pnpm build before each single release of the app' }).action).toBe('merged');
    expect(addMemory(db, { ...base, type: 'lesson', text: 'Run the full build with pnpm build before every single release of the app' }).action).toBe(
      'created'
    );
    expect(addMemory(db, { ...base, workspace: 'seller', text: 'Run the full build with pnpm build before every single release of the app' }).action).toBe(
      'created'
    );
    expect(addMemory(db, { ...base, text: 'Deploy to staging only from the main branch' }).action).toBe('created');
  });

  it('lets a global memory absorb the same repo sentence', () => {
    addMemory(db, { type: 'convention', scope: 'global', text: 'Always write code comments in English' });
    expect(addMemory(db, { type: 'convention', scope: 'repo', workspace: 'eshop', text: 'Always write code comments in English' }).action).toBe('merged');
  });

  it('rejects empty, over-long and repo-less repo memories, redacts secrets, drops private blocks', () => {
    expect(() => addMemory(db, { ...base, text: '   ' })).toThrow(MemoryError);
    expect(() => addMemory(db, { ...base, text: 'x'.repeat(301) })).toThrow(/300/);
    expect(() => addMemory(db, { type: 'fix', scope: 'repo', text: 'No repo given for this memory' })).toThrow(/repo/);
    expect(() => addMemory(db, { ...base, type: 'bogus' as never, text: 'Bad type for this memory' })).toThrow(/type/);
    const secret = `ghp_${'a'.repeat(36)}`;
    const added = addMemory(db, { ...base, text: `Token ${secret} was leaked <private>my password is hunter2</private> in the log` });
    expect(added.memory.text).not.toContain(secret);
    expect(added.memory.text).not.toContain('hunter2');
    const dump =
      JSON.stringify(exportJson(db)) +
      JSON.stringify(db.$sqlite.prepare('SELECT * FROM memory_versions').all()) +
      JSON.stringify(db.$sqlite.prepare('SELECT * FROM memory_fts').all());
    expect(dump).not.toContain(secret);
    expect(dump).not.toContain('hunter2');
  });

  it('cuts an over-long import text at a sentence end when asked to', () => {
    const long = `${'First sentence is short and clear. '.repeat(3)}${'y'.repeat(400)}`;
    const added = addMemory(db, { ...base, text: long, truncate: true });
    expect(added.truncated).toBe(true);
    expect(added.memory.text.length).toBeLessThanOrEqual(300);
  });
});

describe('edit, versions, restore', () => {
  it('keeps every version, diffs them and restores an old one as a new version', () => {
    const { memory } = addMemory(db, { ...base, text: 'Use Redux for client state' });
    const edited = editMemory(db, memory.id, { text: 'Use TanStack Query for client state' }, { reason: 'decision changed' });
    expect(edited.version).toBe(2);
    const versions = listVersions(db, memory.id);
    expect(versions.map((row) => [row.version, row.text, row.changedBy])).toEqual([
      [2, 'Use TanStack Query for client state', 'user'],
      [1, 'Use Redux for client state', 'user'],
    ]);
    expect(versions[0]!.reason).toBe('decision changed');
    const diff = diffVersions(db, memory.id, 1, 2);
    expect(diff.some((part) => part.removed && part.value.includes('Redux'))).toBe(true);
    expect(diff.some((part) => part.added && part.value.includes('TanStack'))).toBe(true);
    const back = restoreVersion(db, memory.id, 1);
    expect(back.version).toBe(3);
    expect(back.text).toBe('Use Redux for client state');
    expect(listVersions(db, memory.id)).toHaveLength(3);
    // The new text is what search finds; the old one is gone from the index.
    expect(searchMemories(db, { query: 'redux' })).toHaveLength(1);
    expect(searchMemories(db, { query: 'tanstack' })).toHaveLength(0);
  });

  it('writes no version when nothing changes, and refuses a text another memory already has', () => {
    const a = addMemory(db, { ...base, text: 'Memory number one is here' }).memory;
    const b = addMemory(db, { ...base, text: 'Memory number two is there' }).memory;
    expect(editMemory(db, a.id, { text: a.text }).version).toBe(1);
    expect(() => editMemory(db, b.id, { text: 'memory number one is here' })).toThrow(/Merge/);
  });

  it('changes type and scope, and needs a repo for scope repo', () => {
    const a = addMemory(db, { type: 'fact', scope: 'global', text: 'The shared design system lives in packages/ui' }).memory;
    expect(() => editMemory(db, a.id, { scope: 'repo' })).toThrow(/repo/);
    const moved = editMemory(db, a.id, { scope: 'repo', workspace: 'eshop', type: 'convention' });
    expect(moved).toMatchObject({ scope: 'repo', originWorkspace: 'eshop', type: 'convention', version: 2 });
  });

  it('accepts an id prefix, and rejects an ambiguous or unknown one', () => {
    const a = addMemory(db, { ...base, text: 'Prefix lookup works for ids' }).memory;
    expect(getMemory(db, editMemory(db, a.id.slice(0, 12), { text: 'Prefix lookup still works for ids' }).id)).not.toBeNull();
    expect(() => editMemory(db, 'ZZZZZZZZ', { text: 'Does not exist at all here' })).toThrow(/No memory/);
  });
});

describe('states', () => {
  it('approves a pending memory, which lifts confidence to 0.9', () => {
    const { memory } = addMemory(db, { ...base, text: 'Global decisions wait for a person', status: 'pending', method: 'llm' });
    expect(memory).toMatchObject({ status: 'pending', confidence: 0.7 });
    expect(approveMemory(db, memory.id)).toMatchObject({ status: 'active', confidence: 0.9 });
  });

  it('rejects a pending memory into the archive and brings it back', () => {
    const { memory } = addMemory(db, { ...base, text: 'A guess nobody confirmed yet', status: 'pending', method: 'llm' });
    expect(rejectMemory(db, memory.id).status).toBe('archived');
    expect(restoreMemory(db, memory.id).status).toBe('active');
    expect(() => rejectMemory(db, memory.id)).toThrow(/pending/);
  });

  it('pins, archives and restores', () => {
    const { memory } = addMemory(db, { ...base, text: 'Pin this one to the top' });
    expect(pinMemory(db, memory.id, true).pinned).toBe(true);
    expect(archiveMemory(db, memory.id).status).toBe('archived');
    expect(listMemories(db).total).toBe(0);
    expect(listMemories(db, { status: 'archived' }).total).toBe(1);
    expect(restoreMemory(db, memory.id).status).toBe('active');
  });

  it('forgets: gone from search, list and export at once, undoable, purged after 30 days', () => {
    const { memory } = addMemory(db, { ...base, text: 'Forget me please and thank you' });
    const day = 86_400_000;
    const t0 = Date.parse('2026-11-01T00:00:00Z');
    forgetMemory(db, memory.id, { now: t0 });
    expect(searchMemories(db, { query: 'forget' })).toHaveLength(0);
    expect(listMemories(db).total).toBe(0);
    expect(exportJson(db, { includeInactive: true }).count).toBe(0);
    expect(exportMarkdown(db)).not.toContain('Forget me');
    expect(listMemories(db, { status: 'forgotten' }).total).toBe(1);
    expect(purgeForgotten(db, t0 + 29 * day).memories).toBe(0);
    expect(restoreMemory(db, memory.id).status).toBe('active');
    expect(searchMemories(db, { query: 'forget' })).toHaveLength(1);
    forgetMemory(db, memory.id, { now: t0 });
    expect(purgeForgotten(db, t0 + 31 * day).memories).toBe(1);
    expect(getMemory(db, memory.id)).toBeNull();
    expect(db.$sqlite.prepare('SELECT COUNT(*) AS n FROM memory_versions').get()).toEqual({ n: 0 });
  });

  it('deletes for good now, with its versions, sources and recalls', () => {
    const { memory } = addMemory(db, { ...base, text: 'Delete me right now for good', method: 'agent' });
    recordRecalls(db, [{ memoryId: memory.id, path: 'mcp-search' }]);
    deleteMemory(db, memory.id);
    for (const table of ['memories', 'memory_versions', 'memory_sources', 'memory_recalls', 'memory_fts']) {
      expect(db.$sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()).toEqual({ n: 0 });
    }
  });

  it('refuses to edit a forgotten memory', () => {
    const { memory } = addMemory(db, { ...base, text: 'Cannot edit once it is forgotten' });
    forgetMemory(db, memory.id);
    expect(() => editMemory(db, memory.id, { text: 'Trying to edit it anyway now' })).toThrow(/forgotten/);
  });

  it('drops recall rows older than 90 days when purging', () => {
    const { memory } = addMemory(db, { ...base, text: 'Recall rows are kept for 90 days' });
    const now = Date.parse('2026-11-27T00:00:00Z');
    recordRecalls(db, [{ memoryId: memory.id, path: 'hook-start', rank: 1, score: 0.9 }], now - 91 * 86_400_000);
    recordRecalls(db, [{ memoryId: memory.id, path: 'mcp-search' }], now - 10 * 86_400_000);
    expect(purgeForgotten(db, now).recalls).toBe(1);
    expect(getMemoryDetail(db, memory.id)!.recallCount).toBe(1);
  });

  it('marks a deletion the agent proposed for a memory it did not create', () => {
    const { memory } = addMemory(db, { ...base, text: 'An agent would like this one gone' });
    expect(proposeDeletion(db, memory.id).deleteProposedAt).not.toBeNull();
    expect(listMemories(db, { deleteProposed: true }).total).toBe(1);
    expect(memoryCounts(db).review).toBe(1);
  });
});

describe('merge', () => {
  it('folds one memory into another and keeps sources, count and a merge version', () => {
    const keep = addMemory(db, { ...base, text: 'Keep this memory text', method: 'agent', source: { sessionId: 'a' } }).memory;
    const drop = addMemory(db, { ...base, text: 'Fold this other text in', method: 'agent', source: { sessionId: 'b' } }).memory;
    const merged = mergeMemories(db, keep.id, drop.id);
    expect(merged.count).toBe(2);
    expect(merged.version).toBe(2);
    expect(listVersions(db, keep.id)[0]).toMatchObject({ changedBy: 'merge' });
    expect(getMemory(db, drop.id)).toMatchObject({ status: 'superseded', supersededBy: keep.id });
    expect(
      getMemoryDetail(db, keep.id)!
        .sources.map((row) => row.sessionId)
        .sort()
    ).toEqual(['a', 'b']);
    expect(searchMemories(db, { query: 'fold' })).toHaveLength(0);
    expect(() => mergeMemories(db, keep.id, keep.id)).toThrow(/different/);
    expect(restoreMemory(db, drop.id).status).toBe('active');
  });
});

describe('search and list', () => {
  beforeEach(() => {
    addMemory(db, { type: 'fix', scope: 'repo', workspace: 'eshop', text: 'Hydration mismatch in Apollo is fixed by wrapping the provider' });
    addMemory(db, { type: 'fix', scope: 'repo', workspace: 'seller', text: 'Hydration warning in the seller table is fixed with suppressHydrationWarning' });
    addMemory(db, { type: 'convention', scope: 'global', text: 'Reply to the user in Vietnamese' });
    addMemory(db, { type: 'decision', scope: 'repo', workspace: 'seller', text: 'Seller center uses TanStack Query', status: 'pending', method: 'llm' });
  });

  it('ranks the memory of the repo you work in first', () => {
    const inEshop = searchMemories(db, { query: 'hydration fix', workspace: 'eshop' });
    expect(inEshop[0]!.memory.originWorkspace).toBe('eshop');
    const inSeller = searchMemories(db, { query: 'hydration fix', workspace: 'seller' });
    expect(inSeller[0]!.memory.originWorkspace).toBe('seller');
    expect(inSeller.map((hit) => hit.rank)).toEqual([1]);
  });

  it('narrows to global plus the repo, so another repo memory is not seen', () => {
    const hits = searchMemories(db, { query: 'hydration', workspace: 'eshop' });
    expect(hits.map((hit) => hit.memory.originWorkspace)).toEqual(['eshop']);
    expect(searchMemories(db, { query: 'hydration' })).toHaveLength(2);
  });

  it('discounts pending memories and finds global ones from any repo', () => {
    expect(searchMemories(db, { query: 'vietnamese', workspace: 'eshop' })).toHaveLength(1);
    const hit = searchMemories(db, { query: 'tanstack', workspace: 'seller' })[0]!;
    expect(hit.memory.status).toBe('pending');
    expect(hit.score).toBeLessThan(1.25);
  });

  it('filters the list by repo, scope, type, status, method, pin and text', () => {
    expect(listMemories(db).total).toBe(4);
    expect(listMemories(db, { workspace: 'seller' }).total).toBe(2);
    expect(listMemories(db, { visibleIn: 'eshop' }).total).toBe(2);
    expect(listMemories(db, { scope: 'global' }).total).toBe(1);
    expect(listMemories(db, { type: ['fix', 'decision'] }).total).toBe(3);
    expect(listMemories(db, { status: 'pending' }).total).toBe(1);
    expect(listMemories(db, { method: 'llm' }).total).toBe(1);
    expect(listMemories(db, { q: 'wrapping provider' }).total).toBe(1);
    expect(listMemories(db, { pinned: true }).total).toBe(0);
    expect(listMemories(db, { limit: 2, offset: 0 }).rows).toHaveLength(2);
    expect(memoryCounts(db)).toMatchObject({ all: 4, active: 3, pending: 1, review: 1 });
  });

  it('filters by the tool of the source session', () => {
    db.$sqlite
      .prepare(
        "INSERT INTO agent_sessions (id, target_id, native_id, workspace_id, machine_id, started_at, last_event_at, status) VALUES ('sess1', 'kiro', 'n1', 'eshop', 'm', '2026-11-27T00:00:00Z', '2026-11-27T00:01:00Z', 'ended')"
      )
      .run();
    addMemory(db, { ...base, text: 'Learned inside a Kiro session', method: 'agent', source: { sessionId: 'sess1', turnIndex: 2 } });
    expect(listMemories(db, { tool: 'kiro' }).total).toBe(1);
    expect(listMemories(db, { tool: 'cursor' }).total).toBe(0);
    const source = getMemoryDetail(db, listMemories(db, { tool: 'kiro' }).rows[0]!.id)!.sources[0]!;
    expect(source).toMatchObject({ sessionId: 'sess1', turnIndex: 2, expired: false });
    db.$sqlite.prepare("DELETE FROM agent_sessions WHERE id = 'sess1'").run();
    expect(getMemoryDetail(db, listMemories(db, { q: 'Kiro session' }).rows[0]!.id)!.sources[0]!.expired).toBe(true);
  });

  it('returns nothing for a query with no usable word', () => {
    expect(searchMemories(db, { query: '?? !!' })).toEqual([]);
    expect(listMemories(db, { q: '??' }).total).toBe(0);
  });
});

describe('import and export', () => {
  const plan = (content: string, options = {}) => planImport(db, content, { workspace: 'eshop', ...options });

  it('previews markdown bullets, then imports them, and does not duplicate on a second import', () => {
    const md =
      '# Notes\n\n- Use pnpm, never npm, in this repo\n- Run `pnpm lint` before pushing a change\n\n## Fixes\n\n- Hydration errors vanish after wrapping the provider\n  in a client component\n\n```\n- not a bullet in a code block\n```\n';
    const first = plan(md, { fileName: 'notes.md' });
    expect(first.format).toBe('markdown');
    expect(first.counts).toEqual({ create: 3, merge: 0, skip: 0 });
    expect(first.items[2]).toMatchObject({ type: 'fix', text: 'Hydration errors vanish after wrapping the provider in a client component' });
    expect(listMemories(db).total).toBe(0);
    const done = applyImport(db, first);
    expect(done).toMatchObject({ created: 3, merged: 0 });
    expect(listMemories(db).rows.every((row) => row.originMethod === 'import' && row.confidence === 0.8)).toBe(true);
    expect(getMemoryDetail(db, done.ids[0]!)!.versions[0]!.reason).toContain('imported from notes.md');
    const again = plan(md, { fileName: 'notes.md' });
    expect(again.counts).toEqual({ create: 0, merge: 3, skip: 0 });
    applyImport(db, again);
    expect(listMemories(db).total).toBe(3);
  });

  it('skips a bullet repeated inside one file and lets the type prefix win', () => {
    const result = plan('- Fix: the build fails without NODE_ENV set\n- Fix: the build fails without NODE_ENV set\n- [decision] Keep one lockfile per repo\n');
    expect(result.counts).toEqual({ create: 2, merge: 0, skip: 1 });
    expect(result.items.map((item) => item.type)).toEqual(['fix', 'fix', 'decision']);
  });

  it('imports AGENTS.md and rule files of a repo, skipping what ACC writes itself', () => {
    const repo = path.join(dir, 'repo');
    mkdirSync(path.join(repo, '.kiro', 'steering'), { recursive: true });
    mkdirSync(path.join(repo, '.cursor', 'rules'), { recursive: true });
    writeFileSync(
      path.join(repo, 'AGENTS.md'),
      '<!-- acc:begin -->\n- ACC managed rule must not come back\n<!-- acc:end -->\n\n- Keep components small and typed\n'
    );
    writeFileSync(path.join(repo, '.kiro', 'steering', 'acc-bootstrap.md'), '- Managed bootstrap rule that must be skipped\n');
    writeFileSync(path.join(repo, '.kiro', 'steering', 'style.md'), '---\ninclusion: always\n---\n- Prefer named exports over default exports\n');
    writeFileSync(
      path.join(repo, '.cursor', 'rules', 'testing.mdc'),
      '---\nglobs: "**/*.test.ts"\n---\nWrite tests next to the file they cover and keep them fast.\n'
    );
    const result = planImport(db, '', { format: 'repo', repoPath: repo, workspace: 'eshop' });
    expect(result.items.map((item) => item.text).sort()).toEqual([
      'Keep components small and typed',
      'Prefer named exports over default exports',
      'Write tests next to the file they cover and keep them fast.',
    ]);
    expect(result.items.every((item) => item.type === 'convention' && item.scope === 'repo')).toBe(true);
    expect(result.items.map((item) => item.from).sort()).toEqual(['.cursor/rules/testing.mdc', '.kiro/steering/style.md', 'AGENTS.md']);
  });

  it('reads an agentmemory export: type map, repo from project, latest versions only', () => {
    const file = JSON.stringify({
      version: '0.9.33',
      memories: [
        {
          id: 'mem_1',
          type: 'bug',
          title: 't',
          content: 'Cursor IDE sessionStart loses additional_context so inject on beforeSubmitPrompt',
          concepts: ['cursor'],
          createdAt: '2026-11-27T09:55:04.406Z',
          isLatest: true,
          project: 'agent-control-center',
        },
        {
          id: 'mem_2',
          type: 'preference',
          title: 't',
          content: 'Always reply in Vietnamese',
          concepts: [],
          createdAt: '2026-11-26T08:33:05.218Z',
          isLatest: true,
        },
        { id: 'mem_3', type: 'bug', title: 't', content: 'An older version of a memory', createdAt: '2026-11-20T08:33:05.218Z', isLatest: false },
        {
          id: 'mem_4',
          type: 'architecture',
          title: 't',
          content: `Long ${'sentence about the architecture. '.repeat(20)}`,
          createdAt: '2026-11-27T08:33:05.218Z',
          isLatest: true,
          project: 'agent-control-center',
        },
      ],
      sessions: [],
    });
    const result = planImport(db, file, { fileName: 'agentmemory.json' });
    expect(result.format).toBe('agentmemory');
    expect(result.items).toHaveLength(3);
    expect(result.items[0]).toMatchObject({ type: 'fix', scope: 'repo', workspace: 'agent-control-center' });
    expect(result.items[1]).toMatchObject({ type: 'convention', scope: 'global', workspace: null });
    expect(result.items[2]).toMatchObject({ type: 'decision', truncated: true });
    expect(result.warnings.join(' ')).toMatch(/300 characters/);
    const done = applyImport(db, result);
    expect(done.created).toBe(3);
    expect(getMemory(db, done.ids[0]!)!.createdAt).toBe('2026-11-27T09:55:04.406Z');
  });

  it('exports JSON and imports it into an empty database with the same data', () => {
    const a = addMemory(db, { ...base, text: 'First memory with a history', method: 'agent', source: { sessionId: 'gone', turnIndex: 3 } }).memory;
    editMemory(db, a.id, { text: 'First memory with a longer history' });
    addMemory(db, { type: 'convention', scope: 'global', text: 'A global convention for everyone', status: 'pending', method: 'llm' });
    const pinned = addMemory(db, { ...base, type: 'lesson', text: 'A pinned lesson to keep around' }).memory;
    pinMemory(db, pinned.id, true);
    archiveMemory(db, addMemory(db, { ...base, text: 'An archived one nobody needs now' }).memory.id);
    forgetMemory(db, addMemory(db, { ...base, text: 'A forgotten one must not travel' }).memory.id);
    db.$sqlite
      .prepare(
        "INSERT INTO memory_entities (id, kind, name, workspace, meta_json) VALUES ('package:eshop:@acc/ui', 'package', '@acc/ui', 'eshop', '{\"path\":\"packages/ui\"}')"
      )
      .run();
    addMemory(db, { ...base, text: 'Buttons come from @acc/ui and nowhere else' });
    const exported = exportJson(db, { includeInactive: true });
    expect(exported.count).toBe(5);
    expect(JSON.stringify(exported)).not.toContain('forgotten one');

    const other = openDatabase(path.join(dir, 'other.db'));
    try {
      const imported = planImport(other, JSON.stringify(exported));
      expect(imported.format).toBe('acc-json');
      expect(imported.counts.create).toBe(5);
      applyImport(other, imported);
      const copy = exportJson(other, { includeInactive: true });
      expect({ ...copy, exportedAt: '' }).toEqual({ ...exported, exportedAt: '' });
      expect(searchMemories(other, { query: 'longer history' })).toHaveLength(1);
      // Importing the same file again changes nothing.
      expect(planImport(other, JSON.stringify(exported)).counts).toEqual({ create: 0, merge: 0, skip: 5 });
    } finally {
      closeDatabase(other);
    }
  });

  it('exports Markdown that reads well and imports back as the same bullets', () => {
    addMemory(db, { ...base, text: 'Hydration errors vanish after wrapping the provider' });
    addMemory(db, { type: 'convention', scope: 'global', text: 'Always write code comments in English' });
    const md = exportMarkdown(db, {}, Date.parse('2026-11-27T00:00:00Z'));
    expect(md).toContain('## Global');
    expect(md).toContain('## eshop');
    expect(md).toContain('### Fixes\n\n- Hydration errors vanish after wrapping the provider');
    const other = openDatabase(':memory:');
    try {
      const back = planImport(other, md, { scope: 'global' });
      expect(back.items.map((item) => [item.type, item.text]).sort()).toEqual([
        ['convention', 'Always write code comments in English'],
        ['fix', 'Hydration errors vanish after wrapping the provider'],
      ]);
    } finally {
      closeDatabase(other);
    }
  });

  it('filters an export by repo', () => {
    addMemory(db, { ...base, text: 'Only in the eshop repo here' });
    addMemory(db, { ...base, workspace: 'seller', text: 'Only in the seller repo here' });
    expect(exportJson(db, { workspace: 'seller' }).memories.map((m) => m.text)).toEqual(['Only in the seller repo here']);
    expect(exportMarkdown(db, { workspace: 'eshop' })).not.toContain('seller');
  });

  it('refuses a JSON file that is neither format, and a repo scope without a repo', () => {
    expect(() => planImport(db, '{"hello": 1}')).toThrow(/not an ACC memory export/);
    expect(() => planImport(db, '- Something worth remembering here', { workspace: undefined, scope: 'repo' })).toThrow(/needs a repo/);
  });
});

describe('settings', () => {
  it('resolves a repo row, then the global row, then the default', () => {
    expect(memorySettings(db, 'eshop')).toMatchObject({ enabled: true, inject: false, llmProvider: null, dailyLlmLimit: 20 });
    expect(memorySettings(db, 'agent-control-center').inject).toBe(false);
    setMemorySetting(db, 'agent-control-center', 'inject', 'on');
    expect(memorySettings(db, 'agent-control-center').inject).toBe(true);
    setMemorySetting(db, '*', 'enabled', 'off');
    expect(memorySettings(db, 'eshop').enabled).toBe(false);
    setMemorySetting(db, 'eshop', 'enabled', 'on');
    setMemorySetting(db, 'eshop', 'inject', 'on');
    setMemorySetting(db, 'eshop', 'llm_provider', 'cursor');
    expect(memorySettings(db, 'eshop')).toMatchObject({ enabled: true, inject: true, llmProvider: 'cursor' });
    expect(memorySettings(db, 'seller').enabled).toBe(false);
  });
});

describe('recall log', () => {
  it('lists the latest recalls with the memory text and the session', () => {
    const a = addMemory(db, { ...base, text: 'Recall me from the log' }).memory;
    const b = addMemory(db, { type: 'convention', scope: 'global', text: 'A global memory in the log' }).memory;
    recordRecalls(db, [{ memoryId: a.id, path: 'hook-start', rank: 1, score: 0.8, sessionId: 's1' }], Date.parse('2026-11-27T09:00:00Z'));
    recordRecalls(db, [{ memoryId: b.id, path: 'mcp-search', rank: 2, score: 0.4, sessionId: 's1' }], Date.parse('2026-11-27T09:40:00Z'));
    const all = listRecentRecalls(db);
    expect(all.map((row) => [row.path, row.sessionId, row.memoryId])).toEqual([
      ['mcp-search', 's1', b.id],
      ['hook-start', 's1', a.id],
    ]);
    expect(listRecentRecalls(db, { workspace: 'seller' }).map((row) => row.memoryId)).toEqual([b.id]);
    expect(listRecentRecalls(db, { sessionId: 'nope' })).toEqual([]);
    expect(getMemory(db, a.id)!.lastUsedAt).toBe('2026-11-27T09:00:00.000Z');
  });
});
