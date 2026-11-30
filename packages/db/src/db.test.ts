import { eq } from 'drizzle-orm';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { replaceRegistryIndex, searchRegistryIndex } from './registry/search.js';
import { closeDatabase, managedFiles, openDatabase, syncRuns, workspaces } from './index.js';

describe('sqlite schema', () => {
  it('stores a workspace, a sync run and a managed file', async () => {
    const db = openDatabase(':memory:');
    await db.insert(workspaces).values({
      id: 'sample',
      path: '/tmp/sample',
      profileId: null,
      delivery: 'local',
      contentMode: 'hybrid',
      updatedAt: '2026-11-25T00:00:00.000Z',
    });
    await db.insert(syncRuns).values({
      id: 'run-1',
      workspaceId: 'sample',
      machineId: 'mac',
      rulesVersion: '0.0.1',
      contentMode: 'hybrid',
      result: 'ok',
      startedAt: '2026-11-25T00:00:00.000Z',
      finishedAt: '2026-11-25T00:00:01.000Z',
    });
    await db.insert(managedFiles).values({
      workspaceId: 'sample',
      path: '.cursor/rules/acc/line-endings.mdc',
      targetId: 'cursor',
      syncRunId: 'run-1',
      scope: 'workspace',
      hash: 'abc',
      status: 'managed',
    });
    const rows = await db.select().from(managedFiles).where(eq(managedFiles.workspaceId, 'sample'));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.status).toBe('managed');
    closeDatabase(db);
  });

  it('searches the registry with FTS5', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'acc-fts-'));
    const file = path.join(dir, 'acc.db');
    replaceRegistryIndex(file, [{ id: 'line-endings', kind: 'rule', title: 'Line endings', body: 'Normalize CRLF to LF before hashing.' }]);
    expect(searchRegistryIndex(file, 'line')[0]?.id).toBe('line-endings');
    expect(searchRegistryIndex(file, '')).toEqual([]);
  });
});
