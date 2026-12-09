import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase, type AccDatabase } from '../client.js';
import { readAllProjectOnly, readProjectOnly, writeProjectOnly } from '../registry/project-only.js';
import { addMemory, rankMemories, renderMemoryBlock, searchMemories, setMemorySetting } from './index.js';

let db: AccDatabase;

beforeEach(() => {
  db = openDatabase(':memory:');
  const insert = db.$sqlite.prepare(
    "INSERT INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES (?, ?, NULL, 'local', 'hybrid', '2026-11-01T00:00:00Z')"
  );
  insert.run('corp', '/tmp/corp');
  insert.run('side', '/tmp/side');
  setMemorySetting(db, 'corp', 'inject', 'on');
});
afterEach(() => closeDatabase(db));

const mem = (text: string, scope: 'repo' | 'global', workspace: string | undefined = scope === 'repo' ? 'corp' : undefined) =>
  addMemory(db, { type: 'convention', scope, workspace, text, status: 'active' }).memory;

describe('project-only setting storage', () => {
  it('is off by default and for unknown workspaces', () => {
    expect(readProjectOnly(db, 'corp')).toEqual({ on: false, keep: [] });
    expect(readProjectOnly(db, 'nope')).toEqual({ on: false, keep: [] });
    expect(writeProjectOnly(db, 'nope', true)).toBe(false);
  });
  it('stores the mode and the allowlist, and keeps the allowlist when only the mode changes', () => {
    expect(writeProjectOnly(db, 'corp', true, [{ kind: 'rule', id: 'commit-rules' }])).toBe(true);
    expect(readProjectOnly(db, 'corp')).toEqual({ on: true, keep: [{ kind: 'rule', id: 'commit-rules' }] });
    expect([...readAllProjectOnly(db).keys()]).toEqual(['corp']);
    writeProjectOnly(db, 'corp', false);
    expect(readProjectOnly(db, 'corp').on).toBe(false);
    expect(readProjectOnly(db, 'corp').keep).toEqual([{ kind: 'rule', id: 'commit-rules' }]);
    expect(readProjectOnly(db, 'side').on).toBe(false);
  });
});

describe('memory scope in project-only mode', () => {
  it('shows global and repo memories while the mode is off', () => {
    mem('company wide naming habit', 'global');
    mem('corp repo naming habit', 'repo');
    const hits = rankMemories(db, { query: 'naming habit', workspace: 'corp' });
    expect(hits.map((hit) => hit.memory.text).sort()).toEqual(['company wide naming habit', 'corp repo naming habit']);
  });
  it('shows repo memories only once the mode is on, in search and in the session-start block', () => {
    mem('company wide naming habit', 'global');
    mem('corp repo naming habit', 'repo');
    writeProjectOnly(db, 'corp', true);
    expect(rankMemories(db, { query: 'naming habit', workspace: 'corp' }).map((hit) => hit.memory.text)).toEqual(['corp repo naming habit']);
    expect(searchMemories(db, { query: 'naming habit', workspace: 'corp' }).map((hit) => hit.memory.text)).toEqual(['corp repo naming habit']);
    const block = renderMemoryBlock(db, 'corp').text;
    expect(block).toContain('corp repo naming habit');
    expect(block).not.toContain('company wide');
  });
  it('lets an allowlisted global memory through, and nothing else global', () => {
    const kept = mem('global release checklist for naming', 'global');
    mem('global unrelated naming rule', 'global');
    writeProjectOnly(db, 'corp', true, [{ kind: 'memory', id: kept.id }]);
    expect(rankMemories(db, { query: 'naming', workspace: 'corp' }).map((hit) => hit.memory.id)).toEqual([kept.id]);
  });
  it('does not touch another workspace', () => {
    mem('company wide naming habit', 'global');
    writeProjectOnly(db, 'corp', true);
    expect(rankMemories(db, { query: 'naming habit', workspace: 'side' })).toHaveLength(1);
  });
});
