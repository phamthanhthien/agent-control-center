import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { handoffStdout, memoryIdsIn, splitMemoryFile } from '@acc/hooks-runtime';
import { closeDatabase, openDatabase, type AccDatabase } from '../client.js';
import {
  RECALL_SPOOL_DIR,
  addMemory,
  agentStatuses,
  approveMemory,
  archiveMemory,
  forgetMemory,
  getMemory,
  injectUsage,
  ingestRecallSpool,
  listRecalls,
  memoryLine,
  pinMemory,
  previewInject,
  purgeForgotten,
  rankMemories,
  recordRecalls,
  renderMemoryBlock,
  renderProfileBlock,
  setManualProfile,
  setMemorySetting,
  writeMemoryInjectFiles,
  type MemoryRow,
} from './index.js';

const DAY = 86_400_000;
let dir: string;
let repo: string;
let db: AccDatabase;
let counter = 0;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'acc-inject-'));
  repo = path.join(dir, 'eshop');
  mkdirSync(path.join(repo, '.git'), { recursive: true });
  writeFileSync(path.join(repo, '.git', 'HEAD'), 'ref: refs/heads/main\n');
  db = openDatabase(':memory:');
  const insert = db.$sqlite.prepare(
    "INSERT INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES (?, ?, NULL, 'local', 'hybrid', '2026-11-01T00:00:00Z')"
  );
  insert.run('eshop', repo);
  insert.run('seller', path.join(dir, 'seller'));
  mkdirSync(path.join(dir, 'seller'), { recursive: true });
  setMemorySetting(db, 'eshop', 'inject', 'on');
});

afterEach(() => {
  closeDatabase(db);
  rmSync(dir, { recursive: true, force: true });
});

function add(text: string, extra: Partial<Parameters<typeof addMemory>[1]> = {}): MemoryRow {
  return addMemory(db, { type: 'fix', scope: 'repo', workspace: 'eshop', text, ...extra }).memory;
}

function session(target = 'kiro', turns = 3): string {
  counter += 1;
  const id = `SESSION${String(counter).padStart(6, '0')}`;
  db.$sqlite
    .prepare(
      `INSERT INTO agent_sessions (id, target_id, native_id, inferred, surface, workspace_id, machine_id, member_id, started_at, last_event_at, status, turns)
       VALUES (?, ?, ?, 0, 'cli', 'eshop', 'm1', 'me', '2026-11-27T09:00:00Z', '2026-11-27T09:30:00Z', 'running', ?)`
    )
    .run(id, target, `native-${id}`, turns);
  return id;
}

describe('ranking', () => {
  it('puts a memory that matches the query ahead of one that only has good priors', () => {
    add('Hydration mismatch in Apollo is fixed by wrapping the provider');
    add('Release notes are written on Friday', { type: 'decision', confidence: 1 });
    const hits = rankMemories(db, { query: 'apollo hydration', workspace: 'eshop', fill: true });
    expect(hits[0]!.memory.text).toContain('Hydration');
    expect(hits.map((hit) => hit.rank)).toEqual([1, 2]);
  });

  it('prefers the repo you work in, then global memories, and never shows another repo', () => {
    add('Seller table hydration warning is silenced locally', { workspace: 'seller' });
    const own = add('Eshop hydration error comes from the cart provider');
    const global = add('Hydration errors usually mean the server and client trees differ', { scope: 'global', workspace: null });
    const hits = rankMemories(db, { query: 'hydration error', workspace: 'eshop' });
    expect(hits.map((hit) => hit.memory.id)).toEqual([own.id, global.id]);
    expect(rankMemories(db, { query: 'hydration error' })).toHaveLength(3);
  });

  it('puts a pinned memory first whatever the score, and a pending one after an active one with a label', () => {
    const plain = add('Use pnpm for every command in this repo', { type: 'convention' });
    const pinned = add('Never commit the .env file', { type: 'convention' });
    pinMemory(db, pinned.id, true);
    const pending = add('Maybe use pnpm workspaces filter flags', { type: 'decision', status: 'pending', method: 'llm' });
    const hits = rankMemories(db, { workspace: 'eshop', fill: true });
    expect(hits[0]!.memory.id).toBe(pinned.id);
    const pnpm = rankMemories(db, { query: 'pnpm', workspace: 'eshop' });
    expect(pnpm.map((hit) => hit.memory.id)).toEqual([plain.id, pending.id]);
    expect(pnpm[1]).toMatchObject({ unconfirmed: true });
    expect(pnpm[0]).toMatchObject({ unconfirmed: false });
    expect(memoryLine(pending)).toContain('(decision, chưa xác nhận)');
    expect(memoryLine(plain)).toMatch(/^- \(convention\) Use pnpm .* \[mem:[0-9A-Z]{12}\]$/);
  });

  it('never returns archived, forgotten or superseded memories', () => {
    const gone = add('Old fix about the checkout flow');
    const archived = add('Archived fix about the checkout flow');
    const kept = add('Current fix about the checkout flow');
    forgetMemory(db, gone.id);
    archiveMemory(db, archived.id);
    const hits = rankMemories(db, { query: 'checkout flow', workspace: 'eshop', fill: true });
    expect(hits.map((hit) => hit.memory.id)).toEqual([kept.id]);
    db.$sqlite.prepare("UPDATE memories SET status = 'superseded' WHERE id = ?").run(kept.id);
    expect(rankMemories(db, { query: 'checkout flow', workspace: 'eshop', fill: true })).toEqual([]);
  });

  it('boosts a memory linked to a package or file the query names', () => {
    db.$sqlite.prepare("INSERT INTO memory_entities (id, kind, name, workspace, meta_json) VALUES ('e1', 'package', '@eshop/cart', 'eshop', NULL)").run();
    const linked = add('Totals are rounded on the server', { type: 'fact' });
    const other = add('Totals are rounded on the client', { type: 'fact' });
    db.$sqlite.prepare('INSERT INTO memory_entity_links (memory_id, entity_id) VALUES (?, ?)').run(linked.id, 'e1');
    const hits = rankMemories(db, { query: 'totals rounded work in @eshop/cart', workspace: 'eshop' });
    expect(hits[0]!.memory.id).toBe(linked.id);
    expect(hits.map((hit) => hit.memory.id)).toContain(other.id);
  });

  it('ranks a text that only names an <outside>/ path below one a reader can follow', () => {
    const vague = add('`pnpm lint` failed; it passed after editing <outside>/eslint.config.mjs.');
    const clear = add('`pnpm lint` failed; it passed after adding the import plugin once in eslint.config.mjs.');
    expect(rankMemories(db, { query: 'pnpm lint failed eslint', workspace: 'eshop' }).map((hit) => hit.memory.id)).toEqual([clear.id, vague.id]);
  });

  it('leaves out the code facts the profile already prints, unless asked', () => {
    add('Stack of eshop: react@18, next@14', { type: 'fact', method: 'auto-rule' });
    add('Prices come from the pricing service', { type: 'fact' });
    expect(rankMemories(db, { workspace: 'eshop', fill: true, skipProfileFacts: true }).map((hit) => hit.memory.text)).toEqual([
      'Prices come from the pricing service',
    ]);
    expect(rankMemories(db, { workspace: 'eshop', fill: true })).toHaveLength(2);
  });
});

describe('the block', () => {
  it('keeps the memory part within 1.5 KB and 8 items, with the item count in the header', () => {
    for (let index = 0; index < 20; index += 1)
      add(`Decision number ${index} about the checkout flow says to keep the cart provider above the router ${'and so on '.repeat(14)}`.slice(0, 290), {
        type: 'decision',
      });
    const block = renderMemoryBlock(db, 'eshop');
    expect(Buffer.byteLength(block.text)).toBeLessThanOrEqual(1536);
    const lines = block.text.split('\n');
    expect(lines[0]).toBe(`[ACC memory · eshop · ${lines.length - 1} mục]`);
    expect(lines.length - 1).toBeLessThanOrEqual(8);
    expect(block.ids).toHaveLength(lines.length - 1);
    expect(memoryIdsIn(block.text)).toEqual(block.ids.map((id) => id.slice(0, 12)));
  });

  it('prints at most 8 short items', () => {
    for (let index = 0; index < 12; index += 1) add(`Short convention number ${index} for the eshop repo`, { type: 'convention' });
    expect(renderMemoryBlock(db, 'eshop').ids).toHaveLength(8);
  });

  it('cuts the profile to 0.5 KB at a line end', () => {
    setManualProfile(db, 'eshop', Array.from({ length: 12 }, (_, index) => `line ${index}: ${'x'.repeat(40)}`).join('\n'));
    // A hand-written profile is capped at 500 characters when stored; the block adds its header on top and stays within 512.
    const profile = renderProfileBlock(db, 'eshop');
    expect(profile.startsWith('[ACC profile · eshop]')).toBe(true);
    expect(Buffer.byteLength(profile)).toBeLessThanOrEqual(512);
    expect(profile.split('\n').every((line) => line.length > 0)).toBe(true);
  });

  it('writes nothing for a repo with no memory and no profile, and removes files when inject goes off', () => {
    const home = path.join(dir, 'home');
    writeMemoryInjectFiles(db, home);
    expect(existsSync(path.join(home, 'memory-inject'))).toBe(false);
    add('Use pnpm for every command', { type: 'convention' });
    writeMemoryInjectFiles(db, home);
    expect(readdirSync(path.join(home, 'memory-inject', 'eshop'))).toEqual(['_.txt']);
    expect(JSON.parse(readFileSync(path.join(home, 'memory.json'), 'utf8'))).toEqual({ roots: [{ root: repo, id: 'eshop' }] });
    setMemorySetting(db, 'eshop', 'inject', 'off');
    writeMemoryInjectFiles(db, home);
    expect(readdirSync(path.join(home, 'memory-inject', 'eshop'))).toEqual([]);
    expect(JSON.parse(readFileSync(path.join(home, 'memory.json'), 'utf8'))).toEqual({ roots: [] });
  });

  it('is empty for a repo with memory off, and a repo not on the default list needs inject switched on', () => {
    add('Use pnpm for every command', { type: 'convention' });
    const home = path.join(dir, 'home');
    setMemorySetting(db, 'eshop', 'enabled', 'off');
    writeMemoryInjectFiles(db, home);
    expect(existsSync(path.join(home, 'memory-inject', 'eshop'))).toBe(false);
    setMemorySetting(db, 'eshop', 'enabled', null);
    setMemorySetting(db, 'eshop', 'inject', null);
    writeMemoryInjectFiles(db, home);
    expect(existsSync(path.join(home, 'memory-inject', 'eshop'))).toBe(false);
  });
});

describe('the hook output', () => {
  function seed(home: string): void {
    add('Use pnpm for every command', { type: 'convention' });
    add('Wrapping the Apollo provider fixes the hydration mismatch', { type: 'fix' });
    add('Prefer TanStack Query for client state', { type: 'decision', status: 'pending', method: 'llm' });
    setManualProfile(db, 'eshop', 'stack: react@18, next@14\ncmds: build=turbo build | test=turbo test');
    writeMemoryInjectFiles(db, home);
  }

  it('prints the profile and the memory for Kiro and Cursor, within 4 KB, labels pending ones, and notes the recall', () => {
    const home = path.join(dir, 'home');
    setMemorySetting(db, '*', 'confirmed_only', 'off');
    seed(home);
    const now = Date.now();
    const kiro = handoffStdout('kiro', 'agentSpawn', home, repo, now, 'kiro-s1');
    expect(kiro).toContain('[ACC profile · eshop]');
    expect(kiro).toContain('[ACC memory · eshop · 3 mục]');
    expect(kiro).toContain('(decision, chưa xác nhận)');
    expect(Buffer.byteLength(kiro)).toBeLessThanOrEqual(4096);
    const cursor = JSON.parse(handoffStdout('cursor', 'beforeSubmitPrompt', home, repo, now, 'cursor-c1')) as { continue: boolean; additional_context: string };
    expect(cursor.continue).toBe(true);
    expect(cursor.additional_context).toContain('[ACC memory · eshop');
    // sessionStart of Cursor CLI does not claim; the claim logic is the same as before M3.
    expect(handoffStdout('cursor', 'beforeSubmitPrompt', home, repo, now, 'cursor-c1')).toBe('');
    expect(handoffStdout('kiro', 'userPromptSubmit', home, repo, now, 'kiro-s1')).toBe('');
    const notes = readdirSync(path.join(home, RECALL_SPOOL_DIR)).flatMap((name) =>
      readFileSync(path.join(home, RECALL_SPOOL_DIR, name), 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line) as { path: string; ids: string[]; target: string })
    );
    expect(notes.map((note) => `${note.target}:${note.path}:${note.ids.length}`)).toEqual(['kiro:hook-start:3', 'cursor:hook-prompt:3']);
  });

  it('prints nothing for a repo that is off, and nothing special when there is no block', () => {
    const home = path.join(dir, 'home');
    seed(home);
    expect(handoffStdout('kiro', 'agentSpawn', home, path.join(dir, 'seller'), Date.now(), 's')).toBe('');
    expect(handoffStdout('kiro', 'agentSpawn', path.join(dir, 'nowhere'), repo, Date.now(), 's')).toBe('');
  });

  it('keeps a long handoff, profile and memory within 4 KB in total, JSON escapes included, cutting the memory first', () => {
    const home = path.join(dir, 'home');
    seed(home);
    for (let index = 0; index < 8; index += 1)
      add(`Quote "${index}" and a newline-free convention with a long tail ${'q'.repeat(230)}`, { type: 'convention' });
    writeMemoryInjectFiles(db, home);
    // A full handoff of 2 KB next to the memory block.
    const handoffDir = path.join(home, 'handoff', 'eshop');
    mkdirSync(handoffDir, { recursive: true });
    writeFileSync(
      path.join(handoffDir, 'main.inject.txt'),
      `# acc-handoff updated=${new Date().toISOString()}\n[ACC handoff · eshop · main]\nMục tiêu: ${'g'.repeat(5000)}\n`
    );
    writeFileSync(path.join(home, 'handoff.json'), JSON.stringify({ roots: [{ root: repo, id: 'eshop', inject: true }] }));
    for (const [target, native] of [
      ['kiro', 'agentSpawn'],
      ['cursor', 'sessionStart'],
      ['cursor', 'beforeSubmitPrompt'],
    ] as const) {
      const out = handoffStdout(target, native, home, repo, Date.now(), `${target}-${native}`);
      expect(Buffer.byteLength(out)).toBeLessThanOrEqual(4096);
      const text = target === 'kiro' ? out : (JSON.parse(out) as { additional_context: string }).additional_context;
      expect(text).toContain('[ACC handoff · eshop · main]');
      expect(text).toContain('[ACC profile · eshop]');
      expect(text).toContain('[ACC memory · eshop');
      expect(text.indexOf('[ACC handoff')).toBeLessThan(text.indexOf('[ACC profile'));
      expect(text.indexOf('[ACC profile')).toBeLessThan(text.indexOf('[ACC memory'));
    }
  });

  it('splits a file back into the same parts', () => {
    const home = path.join(dir, 'home');
    seed(home);
    const raw = readFileSync(path.join(home, 'memory-inject', 'eshop', '_.txt'), 'utf8');
    const parts = splitMemoryFile(raw);
    expect(parts.profile.startsWith('[ACC profile')).toBe(true);
    expect(parts.memory.startsWith('[ACC memory')).toBe(true);
  });

  it('prints confirmed memories only by default and does not backfill with pending ones', () => {
    const home = path.join(dir, 'home');
    seed(home);
    const kiro = handoffStdout('kiro', 'agentSpawn', home, repo, Date.now(), 'kiro-s2');
    expect(kiro).toContain('[ACC memory · eshop · 2 mục]');
    expect(kiro).not.toContain('chưa xác nhận');
    expect(kiro).not.toContain('TanStack');
    const pinnedPending = add('Pinned but still unconfirmed note', { status: 'pending', method: 'llm' });
    pinMemory(db, pinnedPending.id);
    expect(previewInject(db, 'eshop').memory).not.toContain('Pinned but still unconfirmed');
    // With only pending memories left the block is empty.
    for (const row of db.$sqlite.prepare("SELECT id FROM memories WHERE status = 'active'").all() as { id: string }[]) archiveMemory(db, row.id);
    expect(previewInject(db, 'eshop').memory).toBe('');
    expect(rankMemories(db, { workspace: 'eshop', fill: true, status: agentStatuses(db, 'eshop') })).toEqual([]);
    expect(rankMemories(db, { workspace: 'eshop', fill: true, status: agentStatuses(db, 'eshop', true) }).length).toBeGreaterThan(0);
  });

  it('follows the repo setting, then the global one, and rewrites the file when the switch changes', () => {
    const home = path.join(dir, 'home');
    seed(home);
    const file = path.join(home, 'memory-inject', 'eshop', '_.txt');
    expect(readFileSync(file, 'utf8')).not.toContain('TanStack');
    setMemorySetting(db, '*', 'confirmed_only', 'off');
    expect(agentStatuses(db, 'eshop')).toEqual(['active', 'pending']);
    setMemorySetting(db, 'eshop', 'confirmed_only', 'on');
    expect(agentStatuses(db, 'eshop')).toEqual(['active']);
    setMemorySetting(db, 'eshop', 'confirmed_only', null);
    expect(agentStatuses(db, 'eshop')).toEqual(['active', 'pending']);
    writeMemoryInjectFiles(db, home);
    expect(readFileSync(file, 'utf8')).toContain('TanStack');
  });

  it('shows the budget in the usage rows and in the preview', () => {
    const home = path.join(dir, 'home');
    seed(home);
    const preview = previewInject(db, 'eshop');
    expect(preview.totalBytes).toBe(Buffer.byteLength(preview.text));
    expect(preview.memoryBytes).toBeLessThanOrEqual(1536);
    expect(preview.profileBytes).toBeLessThanOrEqual(512);
    const [row] = injectUsage(db, home).filter((item) => item.workspaceId === 'eshop');
    expect(row).toMatchObject({ memoryInject: true, items: 2, maxBytes: 4096, memoryMax: 1536 });
    expect(row!.memoryBytes).toBe(preview.memoryBytes);
  });
});

describe('the recall log', () => {
  it('records what the hook printed, with the session, the path, the rank and a fresh last_used_at', () => {
    const home = path.join(dir, 'home');
    const first = add('Use pnpm for every command', { type: 'convention' });
    add('Wrapping the Apollo provider fixes the hydration mismatch', { type: 'fix' });
    writeMemoryInjectFiles(db, home);
    const sessionId = session('kiro');
    const nativeId = (db.$sqlite.prepare('SELECT native_id FROM agent_sessions WHERE id = ?').get(sessionId) as { native_id: string }).native_id;
    handoffStdout('kiro', 'agentSpawn', home, repo, Date.now(), nativeId);
    expect(getMemory(db, first.id)!.lastUsedAt).toBeNull();
    const result = ingestRecallSpool(db, home, { machineId: 'm1' });
    expect(result).toMatchObject({ notes: 1, recalls: 2, waiting: 0 });
    const recalls = listRecalls(db, first.id);
    expect(recalls).toHaveLength(1);
    expect(recalls[0]).toMatchObject({ sessionId, path: 'hook-start' });
    expect(recalls[0]!.rank).toBeGreaterThan(0);
    expect(getMemory(db, first.id)!.lastUsedAt).not.toBeNull();
    expect(readdirSync(path.join(home, RECALL_SPOOL_DIR))).toEqual([]);
    // Nothing left to read: a second run adds nothing.
    expect(ingestRecallSpool(db, home, { machineId: 'm1' })).toMatchObject({ notes: 0, recalls: 0 });
  });

  it('keeps a note for a session ACC has not seen yet, and logs it without a session once it is old', () => {
    const home = path.join(dir, 'home');
    add('Use pnpm for every command', { type: 'convention' });
    writeMemoryInjectFiles(db, home);
    const now = Date.now();
    handoffStdout('kiro', 'agentSpawn', home, repo, now, 'not-ingested-yet');
    expect(ingestRecallSpool(db, home, { machineId: 'm1', now })).toMatchObject({ notes: 0, waiting: 1 });
    expect(ingestRecallSpool(db, home, { machineId: 'm1', now: now + 20 * 60_000 })).toMatchObject({ notes: 1, recalls: 1, waiting: 0 });
    expect(db.$sqlite.prepare('SELECT session_id FROM memory_recalls').get()).toMatchObject({ session_id: null });
  });

  it('ignores a broken or foreign line and an unknown id', () => {
    const home = path.join(dir, 'home');
    mkdirSync(path.join(home, RECALL_SPOOL_DIR), { recursive: true });
    writeFileSync(
      path.join(home, RECALL_SPOOL_DIR, '20261127-1.ndjson'),
      `not json\n${JSON.stringify({ ts: Date.now(), target: 'kiro', sessionKey: null, root: null, path: 'hook-start', ids: ['ZZZZZZZZZZZZ'] })}\n${JSON.stringify({ ts: 1, target: 'x', ids: 'no' })}\n`
    );
    expect(ingestRecallSpool(db, home, { machineId: 'm1' })).toMatchObject({ recalls: 0 });
  });

  it('keeps recall rows for 90 days', () => {
    const memory = add('Use pnpm for every command', { type: 'convention' });
    const now = Date.now();
    recordRecalls(db, [{ memoryId: memory.id, path: 'mcp-search' }], now - 91 * DAY);
    recordRecalls(db, [{ memoryId: memory.id, path: 'mcp-search' }], now - 89 * DAY);
    expect(purgeForgotten(db, now)).toMatchObject({ recalls: 1 });
    expect(listRecalls(db, memory.id)).toHaveLength(1);
  });

  it('turns a pending memory active when two sessions that worked were handed it', () => {
    const pending = add('Prefer TanStack Query for client state', { type: 'decision', status: 'pending', method: 'llm' });
    const a = session('kiro', 5);
    const b = session('cursor', 4);
    recordRecalls(db, [{ memoryId: pending.id, sessionId: a, path: 'hook-start' }]);
    recordRecalls(db, [{ memoryId: pending.id, sessionId: a, path: 'hook-prompt' }]);
    expect(getMemory(db, pending.id)!.status).toBe('pending');
    recordRecalls(db, [{ memoryId: pending.id, sessionId: b, path: 'hook-start' }]);
    const after = getMemory(db, pending.id)!;
    expect(after.status).toBe('active');
    expect(after.confidence).toBeCloseTo(0.8, 5);
    expect(after.version).toBe(2);
  });

  it('does not count a session that never got going, and leaves a conflicting memory for a person', () => {
    const pending = add('Prefer TanStack Query for client state', { type: 'decision', status: 'pending', method: 'llm' });
    recordRecalls(db, [{ memoryId: pending.id, sessionId: session('kiro', 5), path: 'hook-start' }]);
    recordRecalls(db, [{ memoryId: pending.id, sessionId: session('kiro', 1), path: 'hook-start' }]);
    expect(getMemory(db, pending.id)!.status).toBe('pending');
    db.$sqlite.prepare('UPDATE memories SET conflict = 1 WHERE id = ?').run(pending.id);
    recordRecalls(db, [{ memoryId: pending.id, sessionId: session('kiro', 5), path: 'mcp-search' }]);
    expect(getMemory(db, pending.id)!.status).toBe('pending');
    approveMemory(db, pending.id);
    expect(getMemory(db, pending.id)!.status).toBe('active');
  });
});
