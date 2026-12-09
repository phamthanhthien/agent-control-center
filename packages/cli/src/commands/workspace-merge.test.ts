import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase } from '@acc/db';
import { workspaceCommand } from './workspaceCommand.js';
import { listMergeTargets } from './workspace-merge.js';

let root: string;
const saved = process.env.ACC_HOME;

function sql(statement: string, ...args: string[]): void {
  const db = openDatabase(path.join(root, 'acc.db'));
  try {
    db.$sqlite.prepare(statement).run(...args);
  } finally {
    closeDatabase(db);
  }
}

function one<T>(statement: string, ...args: string[]): T {
  const db = openDatabase(path.join(root, 'acc.db'));
  try {
    return db.$sqlite.prepare(statement).get(...args) as T;
  } finally {
    closeDatabase(db);
  }
}

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'acc-ws-merge-'));
  process.env.ACC_HOME = root;
  sql(
    "INSERT INTO workspaces (id, path, delivery, content_mode, updated_at) VALUES ('shop-old', ?, 'local', 'hybrid', '2026-11-27T00:00:00Z')",
    path.join(root, 'gone', 'shop')
  );
  sql(
    "INSERT INTO workspaces (id, path, delivery, content_mode, updated_at) VALUES ('shop', ?, 'local', 'hybrid', '2026-11-27T00:00:00Z')",
    path.join(root, 'new', 'shop')
  );
  sql("INSERT INTO drift_events (id, workspace_id, machine_id, path, expected_hash, detected_by) VALUES ('d1', 'shop-old', 'm', 'AGENTS.md', 'a', 'detected')");
  sql("INSERT INTO project_profiles (workspace, auto_json, summary, updated_at) VALUES ('shop-old', '{}', 'old', '2026-11-27T00:00:00Z')");
});

afterEach(() => {
  if (saved === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = saved;
  rmSync(root, { recursive: true, force: true });
});

describe('acc workspace merge', () => {
  it('--dry-run --json prints the plan and changes nothing', async () => {
    const out = await workspaceCommand(['merge', 'shop-old', 'shop'], { yes: false, flags: { 'dry-run': true, json: true } });
    const parsed = JSON.parse(out) as { dryRun: boolean; plan: { from: string; to: string; categories: { id: string; count: number }[] } };
    expect(parsed.dryRun).toBe(true);
    expect(parsed.plan.from).toBe('shop-old');
    expect(parsed.plan.categories.find((category) => category.id === 'drift')!.count).toBe(1);
    expect(one<{ n: number }>("SELECT COUNT(*) AS n FROM drift_events WHERE workspace_id = 'shop-old'").n).toBe(1);
  });

  it('--dry-run prints a readable plan', async () => {
    const out = await workspaceCommand(['merge', 'shop-old', 'shop'], { yes: false, flags: { 'dry-run': true } });
    expect(out).toContain('merge shop-old');
    expect(out).toMatch(/drift\s+1/);
    expect(out).toContain('dry run: nothing changed');
  });

  it('merges, honours --only and disables the source unless --keep-source', async () => {
    const out = await workspaceCommand(['merge', 'shop-old', 'shop'], { yes: false, flags: { only: ['drift'] } });
    expect(out).toContain('backup ');
    expect(one<{ n: number }>("SELECT COUNT(*) AS n FROM drift_events WHERE workspace_id = 'shop'").n).toBe(1);
    expect(one<{ n: number }>("SELECT COUNT(*) AS n FROM project_profiles WHERE workspace = 'shop-old'").n).toBe(1);
    expect(one<{ at: string | null }>("SELECT disabled_at AS at FROM workspaces WHERE id = 'shop-old'").at).not.toBeNull();
  });

  it('--keep-source leaves the source on', async () => {
    await workspaceCommand(['merge', 'shop-old', 'shop'], { yes: false, flags: { 'keep-source': true } });
    expect(one<{ at: string | null }>("SELECT disabled_at AS at FROM workspaces WHERE id = 'shop-old'").at).toBeNull();
  });

  it('rejects an unknown category, an unknown workspace and --remove-source without --yes', async () => {
    await expect(workspaceCommand(['merge', 'shop-old', 'shop'], { yes: false, flags: { only: ['nope'] } })).rejects.toThrow(/Unknown category/);
    await expect(workspaceCommand(['merge', 'shop-old', 'missing'], { yes: false, flags: { 'dry-run': true } })).rejects.toThrow(/Unknown workspace/);
    await expect(workspaceCommand(['merge', 'shop-old', 'shop'], { yes: false, flags: { 'remove-source': true } })).rejects.toThrow(/--yes/);
  });

  it('prints the usage with only one workspace', async () => {
    expect(await workspaceCommand(['merge', 'shop-old'], { yes: false })).toContain('acc workspace merge <from> <to>');
  });
});

describe('merge targets', () => {
  it('puts the workspace with the same folder name first and marks a missing path', () => {
    sql(
      "INSERT INTO workspaces (id, path, delivery, content_mode, updated_at) VALUES ('other', ?, 'local', 'hybrid', '2026-11-27T00:00:00Z')",
      path.join(root, 'new', 'other')
    );
    const targets = listMergeTargets('shop-old');
    expect(targets.map((target) => target.id)).toEqual(['shop', 'other']);
    expect(targets[0]).toMatchObject({ id: 'shop', suggestion: 'name', pathMissing: true });
    expect(() => listMergeTargets('nope')).toThrow(/Unknown workspace/);
  });

  it('prefers the same git remote over the same name', () => {
    const old = path.join(root, 'old-clone');
    const fresh = path.join(root, 'fresh-clone');
    for (const folder of [old, fresh]) {
      mkdirSync(path.join(folder, '.git'), { recursive: true });
      writeFileSync(path.join(folder, '.git', 'config'), '[remote "origin"]\n\turl = git@github.com:me/Shop.git\n');
    }
    sql("INSERT INTO workspaces (id, path, delivery, content_mode, updated_at) VALUES ('a-old', ?, 'local', 'hybrid', '2026-11-27T00:00:00Z')", old);
    sql("INSERT INTO workspaces (id, path, delivery, content_mode, updated_at) VALUES ('z-fresh', ?, 'local', 'hybrid', '2026-11-27T00:00:00Z')", fresh);
    const targets = listMergeTargets('a-old');
    expect(targets[0]).toMatchObject({ id: 'z-fresh', suggestion: 'remote' });
  });
});
