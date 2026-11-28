import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase, type AccDatabase } from '../index.js';
import { addMemory, listMemories, memoryCounts } from './index.js';

let db: AccDatabase;

beforeEach(() => {
  db = openDatabase(':memory:');
  for (const id of ['repo-a', 'unassigned']) {
    db.$sqlite
      .prepare(
        "INSERT INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES (?, ?, NULL, 'local', 'hybrid', '2026-11-27T00:00:00Z')"
      )
      .run(id, `/tmp/${id}`);
  }
  addMemory(db, { text: 'Repo A uses pnpm workspaces for packages.', type: 'fact', scope: 'repo', workspace: 'repo-a', method: 'user' });
  addMemory(db, {
    text: 'Imported session said to prefer vitest over jest.',
    type: 'decision',
    scope: 'repo',
    workspace: 'unassigned',
    method: 'llm',
    status: 'pending',
  });
});

afterEach(() => closeDatabase(db));

describe('unassigned memories', () => {
  it('are hidden from default lists and counts', () => {
    expect(listMemories(db).rows.map((row) => row.originWorkspace)).toEqual(['repo-a']);
    expect(memoryCounts(db)).toMatchObject({ all: 1, pending: 0, review: 0 });
  });

  it('show with the filter, or when the repo filter names them', () => {
    expect(listMemories(db, { includeUnassigned: true }).total).toBe(2);
    expect(listMemories(db, { workspace: 'unassigned' }).total).toBe(1);
    expect(memoryCounts(db, undefined, { includeUnassigned: true })).toMatchObject({ all: 2, pending: 1, review: 1 });
  });
});
