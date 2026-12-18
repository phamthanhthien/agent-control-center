import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase, type AccDatabase } from '../index.js';
import { deleteWorkspaceHome, readAllWorkspaceHomes, readWorkspaceHome, writeWorkspaceHome } from './homes.js';
import { mergeWorkspace, planWorkspaceMerge } from './merge.js';
import { archiveWorkspace, undeleteWorkspace } from './trash.js';

let dir: string;
let db: AccDatabase;

function workspace(id: string): void {
  db.$sqlite
    .prepare("INSERT INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES (?, ?, NULL, 'local', 'hybrid', '2026-12-01T00:00:00Z')")
    .run(id, path.join(dir, id));
}

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'acc-homes-db-'));
  db = openDatabase(path.join(dir, 'acc.db'));
});

afterEach(() => {
  closeDatabase(db);
  rmSync(dir, { recursive: true, force: true });
});

describe('workspace_homes', () => {
  it('records, reads, replaces and deletes a match', () => {
    expect(readWorkspaceHome(db, 'shop')).toBeNull();
    writeWorkspaceHome(
      db,
      { workspaceId: 'shop', homeId: 'acme', manifestId: 'shop-web', matchedBy: 'remote', appliedSha: 'abc' },
      new Date('2026-12-18T10:00:00Z')
    );
    expect(readWorkspaceHome(db, 'shop')).toEqual({
      workspaceId: 'shop',
      homeId: 'acme',
      manifestId: 'shop-web',
      matchedBy: 'remote',
      appliedSha: 'abc',
      updatedAt: '2026-12-18T10:00:00.000Z',
    });
    writeWorkspaceHome(db, { workspaceId: 'shop', homeId: 'other', manifestId: 'web', matchedBy: 'manual' });
    expect(readWorkspaceHome(db, 'shop')).toMatchObject({ homeId: 'other', manifestId: 'web', matchedBy: 'manual', appliedSha: null });
    expect(readAllWorkspaceHomes(db)).toHaveLength(1);
    expect(deleteWorkspaceHome(db, 'shop')).toBe(true);
    expect(deleteWorkspaceHome(db, 'shop')).toBe(false);
    expect(readAllWorkspaceHomes(db)).toEqual([]);
  });

  it('rejects a match kind the table does not know', () => {
    expect(() =>
      db.$sqlite
        .prepare("INSERT INTO workspace_homes (workspace_id, home_id, manifest_id, matched_by, updated_at) VALUES ('a', 'h', 'm', 'guess', 'now')")
        .run()
    ).toThrow();
  });

  it('deletes only automatic matches when asked to', () => {
    writeWorkspaceHome(db, { workspaceId: 'auto', homeId: 'acme', manifestId: 'a', matchedBy: 'folder' });
    writeWorkspaceHome(db, { workspaceId: 'hand', homeId: 'acme', manifestId: 'b', matchedBy: 'manual' });
    expect(deleteWorkspaceHome(db, 'auto', { onlyAutomatic: true })).toBe(true);
    expect(deleteWorkspaceHome(db, 'hand', { onlyAutomatic: true })).toBe(false);
    expect(readWorkspaceHome(db, 'hand')).not.toBeNull();
  });

  it('is created on open and survives a second open', () => {
    writeWorkspaceHome(db, { workspaceId: 'shop', homeId: 'acme', manifestId: 'shop-web', matchedBy: 'remote' });
    closeDatabase(db);
    db = openDatabase(path.join(dir, 'acc.db'));
    expect(readWorkspaceHome(db, 'shop')).not.toBeNull();
  });
});

describe('workspace_homes and workspace merge', () => {
  it('counts the row in the switches category and moves it to a target that has none', () => {
    workspace('shop-old');
    workspace('shop');
    writeWorkspaceHome(db, { workspaceId: 'shop-old', homeId: 'acme', manifestId: 'shop-web', matchedBy: 'manual' });
    const plan = planWorkspaceMerge(db, 'shop-old', 'shop');
    expect(plan.categories.find((item) => item.id === 'switches')?.detail.workspace_homes).toBe(1);
    mergeWorkspace(db, 'shop-old', 'shop', { accHome: dir });
    expect(readWorkspaceHome(db, 'shop')).toMatchObject({ homeId: 'acme', manifestId: 'shop-web', matchedBy: 'manual' });
    expect(readWorkspaceHome(db, 'shop-old')).toBeNull();
  });

  it('keeps the match of the target when both have one', () => {
    workspace('shop-old');
    workspace('shop');
    writeWorkspaceHome(db, { workspaceId: 'shop-old', homeId: 'old-home', manifestId: 'old', matchedBy: 'remote' });
    writeWorkspaceHome(db, { workspaceId: 'shop', homeId: 'acme', manifestId: 'shop-web', matchedBy: 'remote' });
    mergeWorkspace(db, 'shop-old', 'shop', { accHome: dir });
    expect(readWorkspaceHome(db, 'shop')).toMatchObject({ homeId: 'acme', manifestId: 'shop-web' });
    expect(readWorkspaceHome(db, 'shop-old')).toBeNull();
  });

  it('follows the workspace into the trash and back', () => {
    workspace('shop');
    writeWorkspaceHome(db, { workspaceId: 'shop', homeId: 'acme', manifestId: 'shop-web', matchedBy: 'folder' });
    archiveWorkspace(db, dir, 'shop');
    expect(readWorkspaceHome(db, 'shop')).toBeNull();
    undeleteWorkspace(db, dir, 'shop');
    expect(readWorkspaceHome(db, 'shop')).toMatchObject({ homeId: 'acme', matchedBy: 'folder' });
  });
});
