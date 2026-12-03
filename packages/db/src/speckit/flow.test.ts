import { describe, expect, it } from 'vitest';
import {
  clearFlowOverride,
  closeDatabase,
  listSpecSessionFacts,
  openDatabase,
  readFlowAssignments,
  readFlowDefaults,
  readFlowOverrides,
  setFlowAssignment,
  setFlowDefault,
  setFlowOverride,
} from '../index.js';

describe('speckit flow store', () => {
  it('keeps defaults, per-spec overrides and assignments apart', () => {
    const db = openDatabase(':memory:');
    expect(readFlowDefaults(db)).toEqual({});
    setFlowDefault(db, 'clarify', 'off');
    setFlowOverride(db, 'app', '001-a', 'clarify', 'on');
    setFlowOverride(db, 'app', '002-b', 'plan', 'off');
    expect(readFlowDefaults(db)).toEqual({ clarify: 'off' });
    expect(readFlowOverrides(db, 'app', '001-a')).toEqual({ clarify: 'on' });
    expect(readFlowOverrides(db, 'app', '002-b')).toEqual({ plan: 'off' });
    expect(readFlowOverrides(db, 'other', '001-a')).toEqual({});
    closeDatabase(db);
  });

  it('changes a default without touching an override, and clears one override on request', () => {
    const db = openDatabase(':memory:');
    setFlowOverride(db, 'app', '001-a', 'clarify', 'on');
    setFlowDefault(db, 'clarify', 'on');
    setFlowDefault(db, 'clarify', 'off');
    expect(readFlowDefaults(db)).toEqual({ clarify: 'off' });
    expect(readFlowOverrides(db, 'app', '001-a')).toEqual({ clarify: 'on' });
    expect(clearFlowOverride(db, 'app', '001-a', 'clarify')).toBe(true);
    expect(clearFlowOverride(db, 'app', '001-a', 'clarify')).toBe(false);
    expect(readFlowOverrides(db, 'app', '001-a')).toEqual({});
    closeDatabase(db);
  });

  it('stores the flow assignment under the empty key and a step assignment under its key, and removes either', () => {
    const db = openDatabase(':memory:');
    setFlowAssignment(db, 'app', '001-a', '', 'kiro');
    setFlowAssignment(db, 'app', '001-a', 'plan', 'claude');
    setFlowAssignment(db, 'app', '001-a', 'plan', 'codex');
    expect(readFlowAssignments(db, 'app', '001-a')).toEqual({ '': 'kiro', plan: 'codex' });
    setFlowAssignment(db, 'app', '001-a', 'plan', null);
    expect(readFlowAssignments(db, 'app', '001-a')).toEqual({ '': 'kiro' });
    closeDatabase(db);
  });

  it('rejects a value that is not on or off', () => {
    const db = openDatabase(':memory:');
    expect(() => db.$sqlite.prepare("INSERT INTO speckit_flow_defaults VALUES ('x', 'maybe', 'now')").run()).toThrow();
    closeDatabase(db);
  });
});

describe('listSpecSessionFacts', () => {
  const insert = (db: ReturnType<typeof openDatabase>, id: string, workspace: string, tool: string, feature: string | null) =>
    db.$sqlite
      .prepare(
        `INSERT INTO agent_sessions (id, target_id, workspace_id, machine_id, started_at, last_event_at, status, spec_feature)
         VALUES (?, ?, ?, 'm', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', 'ended', ?)`
      )
      .run(id, tool, workspace, feature);
  const file = (db: ReturnType<typeof openDatabase>, id: string, path: string) =>
    db.$sqlite.prepare("INSERT INTO agent_session_files (session_id, path, edits, first_at, last_at) VALUES (?, ?, 1, 'a', 'b')").run(id, path);

  it('returns sessions linked by spec_feature or with a file under specs/, with all their files', () => {
    const db = openDatabase(':memory:');
    insert(db, 's1', 'app', 'kiro', null);
    file(db, 's1', 'specs/001-a/spec.md');
    file(db, 's1', 'src/index.ts');
    insert(db, 's2', 'app', 'cursor', '001-a');
    insert(db, 's3', 'app', 'cursor', null);
    file(db, 's3', 'src/index.ts');
    insert(db, 's4', 'other', 'kiro', null);
    file(db, 's4', 'specs/001-a/spec.md');
    const facts = listSpecSessionFacts(db, 'app');
    expect(facts.map((fact) => fact.id)).toEqual(['s1', 's2']);
    expect(facts[0]).toMatchObject({ tool: 'kiro', specFeature: null, files: expect.arrayContaining(['specs/001-a/spec.md', 'src/index.ts']) });
    expect(facts[1]).toMatchObject({ tool: 'cursor', specFeature: '001-a', files: [] });
    closeDatabase(db);
  });
});
