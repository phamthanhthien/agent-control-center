import { mkdtempSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { closeDatabase, getSessionWorktree, listSessionWorktrees, openDatabase, setWorktreeState } from './index.js';

const columns = (file: string): string[] => {
  const db = openDatabase(file);
  try {
    return (db.$sqlite.prepare('PRAGMA table_info(agent_sessions)').all() as { name: string }[]).map((c) => c.name);
  } finally {
    closeDatabase(db);
  }
};

describe('worktree columns of agent_sessions', () => {
  it('adds them to a database made before they existed, and keeps old rows', () => {
    const file = path.join(mkdtempSync(path.join(tmpdir(), 'acc-wtcol-')), 'acc.db');
    const first = openDatabase(file);
    first.$sqlite.exec(
      "INSERT INTO agent_sessions (id, target_id, workspace_id, machine_id, started_at, last_event_at, status, source) VALUES ('old', 'kiro', 'app', 'm', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', 'ended', 'acp')"
    );
    // Make it look like a database from before this change.
    for (const column of ['worktree_path', 'base_ref', 'base_sha', 'worktree_state']) first.$sqlite.exec(`ALTER TABLE agent_sessions DROP COLUMN ${column}`);
    closeDatabase(first);
    // Read the file without ACC's upgrade step: the columns are really gone.
    const raw = new DatabaseSync(file);
    const before = (raw.prepare('PRAGMA table_info(agent_sessions)').all() as { name: string }[]).map((c) => c.name);
    raw.close();
    expect(before).not.toContain('worktree_path');
    expect(before).not.toContain('worktree_state');

    expect(columns(file)).toEqual(expect.arrayContaining(['worktree_path', 'base_ref', 'base_sha', 'worktree_state']));
    // A second open changes nothing.
    expect(columns(file).filter((name) => name === 'base_sha')).toHaveLength(1);
    const db = openDatabase(file);
    try {
      expect(getSessionWorktree(db, 'old')).toBeNull();
      expect(listSessionWorktrees(db)).toEqual([]);
    } finally {
      closeDatabase(db);
    }
  });

  it('only accepts the four states, and only for a session that has a worktree', () => {
    const file = path.join(mkdtempSync(path.join(tmpdir(), 'acc-wtcol-')), 'acc.db');
    const db = openDatabase(file);
    try {
      db.$sqlite.exec(
        "INSERT INTO agent_sessions (id, target_id, workspace_id, machine_id, started_at, last_event_at, status, source, worktree_path, base_ref, base_sha, worktree_state) VALUES ('s1', 'kiro', 'app', 'm', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', 'ended', 'acp', '/r/.worktrees/acc-1', 'main', 'abc', 'active')"
      );
      expect(getSessionWorktree(db, 's1')).toMatchObject({ path: '/r/.worktrees/acc-1', baseRef: 'main', baseSha: 'abc', state: 'active' });
      expect(setWorktreeState(db, 's1', 'merged')).toBe(true);
      expect(listSessionWorktrees(db, { state: 'merged' })).toHaveLength(1);
      expect(listSessionWorktrees(db, { state: 'active' })).toHaveLength(0);
      expect(setWorktreeState(db, 'nope', 'kept')).toBe(false);
      expect(() => db.$sqlite.exec("UPDATE agent_sessions SET worktree_state = 'weird' WHERE id = 's1'")).toThrow(/CHECK/);
    } finally {
      closeDatabase(db);
    }
  });
});
