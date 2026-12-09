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

  it('returns description and snippet with each hit', () => {
    const file = path.join(mkdtempSync(path.join(tmpdir(), 'acc-fts-')), 'acc.db');
    replaceRegistryIndex(file, [
      {
        id: 'ui-kit',
        kind: 'skill',
        title: 'ui-kit',
        description: 'Dùng khi thiết kế giao diện',
        body: `${'filler '.repeat(40)}\nthiết kế lại trang chủ\n${'tail '.repeat(40)}`,
      },
      { id: 'plain', kind: 'rule', title: 'Plain', body: 'Nothing special here about hashing.' },
    ]);
    const hit = searchRegistryIndex(file, 'hash')[0];
    expect(hit).toEqual({ id: 'plain', kind: 'rule', title: 'Plain', description: '', snippet: expect.stringContaining('hashing') });
    const [vi] = searchRegistryIndex(file, 'thiet ke');
    expect(vi).toMatchObject({ id: 'ui-kit', kind: 'skill', title: 'ui-kit', description: 'Dùng khi thiết kế giao diện' });
    expect(vi?.snippet).toMatch(/thiết kế/);
    expect(vi?.snippet).not.toMatch(/[\n<>[\]]/);
    expect(vi?.snippet.split(/\s+/).length).toBeLessThanOrEqual(40);
  });

  it('matches accented words with or without accents, and đ', () => {
    const file = path.join(mkdtempSync(path.join(tmpdir(), 'acc-fts-')), 'acc.db');
    replaceRegistryIndex(file, [
      { id: 'a', kind: 'skill', title: 'a', description: 'Thiết kế giao diện', body: 'x' },
      { id: 'b', kind: 'rule', title: 'b', body: 'Đường dẫn và đặt tên' },
    ]);
    for (const query of ['thiết kế', 'thiet ke', 'THIẾT KẾ', 'giao diện', 'GIAO DIEN']) {
      expect(searchRegistryIndex(file, query).map((hit) => hit.id)).toEqual(['a']);
    }
    for (const query of ['đường', 'duong', 'ĐƯỜNG', 'dat ten']) {
      expect(searchRegistryIndex(file, query).map((hit) => hit.id)).toEqual(['b']);
    }
  });

  it('caps hits at 20 and returns nothing for punctuation-only queries', () => {
    const file = path.join(mkdtempSync(path.join(tmpdir(), 'acc-fts-')), 'acc.db');
    replaceRegistryIndex(
      file,
      Array.from({ length: 30 }, (_, index) => ({ id: `r${index}`, kind: 'rule', title: `r${index}`, body: 'common word' }))
    );
    expect(searchRegistryIndex(file, 'common')).toHaveLength(20);
    expect(searchRegistryIndex(file, '  !? ')).toEqual([]);
  });
});
