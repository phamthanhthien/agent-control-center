import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { applySwitchBatch, closeDatabase, listSwitchChanges, openDatabase, readSwitches, removeSwitch, setSwitch } from '../index.js';

const context = { source: 'cli' as const, machineId: 'm1' };

function tempDb() {
  return openDatabase(path.join(mkdtempSync(path.join(tmpdir(), 'acc-switch-')), 'acc.db'));
}

describe('artifact switches', () => {
  it('stores a global and a repo switch, and inherit deletes the row', () => {
    const db = tempDb();
    setSwitch(db, { kind: 'rule', id: 'docs-english', workspaceId: null, state: 'off' }, context);
    setSwitch(db, { kind: 'rule', id: 'docs-english', workspaceId: 'a', state: 'on' }, context);
    expect(readSwitches(db)).toHaveLength(2);
    expect(removeSwitch(db, { kind: 'rule', id: 'docs-english', workspaceId: 'a' }, context)).toBe(true);
    expect(readSwitches(db)).toEqual([{ kind: 'rule', artifactId: 'docs-english', workspaceId: null, state: 'off' }]);
    closeDatabase(db);
  });

  it('keeps one global row per artifact even though NULLs are distinct', () => {
    const db = tempDb();
    const insert = () =>
      db.$sqlite.prepare("INSERT INTO artifact_switches (kind, artifact_id, workspace_id, state, updated_at) VALUES ('rule', 'x', NULL, 'on', 'now')").run();
    insert();
    expect(insert).toThrow(/UNIQUE/);
    setSwitch(db, { kind: 'rule', id: 'x', workspaceId: null, state: 'off' }, context);
    expect(readSwitches(db)).toHaveLength(1);
    expect(readSwitches(db)[0]?.state).toBe('off');
    closeDatabase(db);
  });

  it('rejects a duplicate repo row', () => {
    const db = tempDb();
    const insert = () =>
      db.$sqlite.prepare("INSERT INTO artifact_switches (kind, artifact_id, workspace_id, state, updated_at) VALUES ('skill', 'x', 'a', 'on', 'now')").run();
    insert();
    expect(insert).toThrow(/UNIQUE/);
    closeDatabase(db);
  });

  it('logs history with from and to, and skips no-ops', () => {
    const db = tempDb();
    setSwitch(db, { kind: 'rule', id: 'r', workspaceId: 'a', state: 'off' }, { ...context, now: new Date('2026-11-26T01:00:00Z') });
    expect(setSwitch(db, { kind: 'rule', id: 'r', workspaceId: 'a', state: 'off' }, context)).toBe(false);
    setSwitch(db, { kind: 'rule', id: 'r', workspaceId: 'a', state: 'on' }, { ...context, source: 'api', now: new Date('2026-11-26T02:00:00Z') });
    removeSwitch(db, { kind: 'rule', id: 'r', workspaceId: 'a' }, { ...context, now: new Date('2026-11-26T03:00:00Z') });
    const rows = listSwitchChanges(db);
    expect(rows.map((row) => `${row.fromState}>${row.toState}:${row.source}`)).toEqual(['on>inherit:cli', 'off>on:api', 'inherit>off:cli']);
    closeDatabase(db);
  });

  it('writes nothing when a batch fails halfway', () => {
    const db = tempDb();
    setSwitch(db, { kind: 'rule', id: 'keep', workspaceId: null, state: 'on' }, context);
    const bad = [
      { kind: 'rule' as const, id: 'one', workspaceId: 'a', state: 'off' as const },
      { kind: 'rule' as const, id: 'two', workspaceId: 'a', state: 'bogus' as never },
    ];
    expect(() => applySwitchBatch(db, bad, context)).toThrow();
    expect(readSwitches(db)).toHaveLength(1);
    expect(listSwitchChanges(db)).toHaveLength(1);
    closeDatabase(db);
  });
});
