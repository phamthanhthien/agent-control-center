import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { openDatabase, closeDatabase, gatewayState, setLoadOverride } from '../index.js';

it('migrates constrained rows and preserves pins across opens', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'acc-migrate-'));
  try {
    const file = path.join(dir, 'acc.db');
    const old = new DatabaseSync(file);
    try {
      old.exec(`CREATE TABLE workspace_load_overrides(workspace_id TEXT,kind TEXT CHECK(kind IN ('rule','skill')),artifact_id TEXT,mode TEXT CHECK(mode='on-demand'),updated_at TEXT,PRIMARY KEY(workspace_id,kind,artifact_id));
 INSERT INTO workspace_load_overrides VALUES('repo','skill','a','on-demand','now');`);
    } finally {
      old.close();
    }
    for (let i = 0; i < 2; i++) {
      const db = openDatabase(file);
      try {
        expect(gatewayState(db, 'repo').choices['skill:a']).toBe('on-demand');
        expect(setLoadOverride(db, 'repo', 'agent', 'plan', 'pinned')).toBe(i === 0);
        setLoadOverride(db, 'repo', 'mcp', 'demo', 'on-demand');
        setLoadOverride(db, 'repo', 'mcp', 'demo', 'pinned');
        expect(gatewayState(db, 'repo').choices['mcp:demo']).toBe('pinned');
        expect(() => setLoadOverride(db, 'repo', 'rule', 'acc-bootstrap', 'pinned')).toThrow();
      } finally {
        closeDatabase(db);
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
