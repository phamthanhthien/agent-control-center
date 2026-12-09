import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { AcpRecorder, attributeEdits, closeDatabase, countSessionTurns, getSessionChangeContext, listSessionFileEdits, openDatabase } from '../index.js';

const NOW = Date.parse('2026-12-01T05:00:00.000Z');

function setup() {
  const home = mkdtempSync(path.join(tmpdir(), 'acc-changes-db-'));
  return { home, db: openDatabase(path.join(home, 'acc.db')) };
}

const edit = (path: string) => ({
  id: `t-${path}`,
  name: 'write',
  kind: 'edit',
  ok: true,
  diffs: [{ path: `/work/app/${path}`, oldText: null, newText: 'x' }],
});

describe('attributeEdits', () => {
  it('numbers each edit by the prompts that came before it', () => {
    const out = attributeEdits(
      [
        { path: 'a.ts', seq: 3 },
        { path: 'b.ts', seq: 7 },
        { path: 'a.ts', seq: 12 },
      ],
      [2, 6, 10]
    );
    expect(out.map((e) => e.turn)).toEqual([1, 2, 3]);
  });

  it('gives an edit before any prompt no turn, and does not rely on the order of the starts', () => {
    expect(attributeEdits([{ path: 'a.ts', seq: 1 }], [5]).map((e) => e.turn)).toEqual([null]);
    expect(attributeEdits([{ path: 'a.ts', seq: 9 }], [8, 2]).map((e) => e.turn)).toEqual([2]);
    expect(attributeEdits([{ path: 'a.ts', seq: 9 }], []).map((e) => e.turn)).toEqual([null]);
  });
});

describe('session change records', () => {
  it('reads the edits of two turns with their turn numbers', () => {
    const { home, db } = setup();
    const rec = AcpRecorder.start(db, home, { workspaceId: 'app', machineId: 'm', target: 'kiro', nativeId: 'n1', cwd: '/work/app', now: NOW });
    rec.prompt('first', NOW + 1);
    rec.tool(edit('a.txt'), NOW + 2);
    rec.tool(edit('b.txt'), NOW + 3);
    rec.stop('end_turn', NOW + 4);
    rec.prompt('second', NOW + 5);
    rec.tool(edit('a.txt'), NOW + 6);
    rec.stop('end_turn', NOW + 7);
    expect(listSessionFileEdits(db, rec.id).map((e) => [e.path, e.turn])).toEqual([
      ['a.txt', 1],
      ['b.txt', 1],
      ['a.txt', 2],
    ]);
    expect(countSessionTurns(db, rec.id)).toBe(2);
    closeDatabase(db);
  });

  it('records the start commit and the files that were already changed, and keeps them when the session is resumed', () => {
    const { home, db } = setup();
    const rec = AcpRecorder.start(db, home, {
      workspaceId: 'app',
      machineId: 'm',
      target: 'kiro',
      nativeId: 'n2',
      cwd: '/work/app',
      start: { sha: 'abc123', dirty: ['src/old.ts', 'notes.md'] },
      now: NOW,
    });
    expect(getSessionChangeContext(db, rec.id)).toMatchObject({
      cwd: '/work/app',
      worktreePath: null,
      baseSha: null,
      startSha: 'abc123',
      startDirty: ['src/old.ts', 'notes.md'],
    });
    // Same native id again (a hook row taken over): the first record stays.
    AcpRecorder.start(db, home, {
      workspaceId: 'app',
      machineId: 'm',
      target: 'kiro',
      nativeId: 'n2',
      cwd: '/work/app',
      start: { sha: 'def456', dirty: [] },
      now: NOW + 10,
    });
    expect(getSessionChangeContext(db, rec.id)?.startSha).toBe('abc123');
    closeDatabase(db);
  });

  it('uses the worktree as the folder and reports an old session without a record as unknown', () => {
    const { home, db } = setup();
    const rec = AcpRecorder.start(db, home, {
      workspaceId: 'app',
      machineId: 'm',
      target: 'kiro',
      nativeId: 'n3',
      cwd: '/work/app/.worktrees/acc-1',
      worktree: { path: '/work/app/.worktrees/acc-1', branch: 'acc/x', baseRef: 'main', baseSha: 'bbb' },
      now: NOW,
    });
    expect(getSessionChangeContext(db, rec.id)).toMatchObject({ cwd: '/work/app/.worktrees/acc-1', baseSha: 'bbb', startSha: null, startDirty: null });
    const old = AcpRecorder.start(db, home, { workspaceId: 'app', machineId: 'm', target: 'kiro', nativeId: 'n4', cwd: '/work/app', now: NOW });
    expect(getSessionChangeContext(db, old.id)).toMatchObject({ baseSha: null, startSha: null, startDirty: null });
    expect(getSessionChangeContext(db, 'missing')).toBeNull();
    closeDatabase(db);
  });
});
