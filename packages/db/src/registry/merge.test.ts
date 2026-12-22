import { existsSync, mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase, type AccDatabase } from '../index.js';
import { addMemory, getMemory } from '../memory/index.js';
import { MERGE_CATEGORIES, MERGE_DROPPED_TABLES, mergeWorkspace, planWorkspaceMerge, rewriteWorkspacePath } from './merge.js';

let dir: string;
let db: AccDatabase;

const OLD = '/work/old/shop';
const NEW = '/work/new/shop';

function run(sql: string, ...args: (string | number | null)[]): void {
  db.$sqlite.prepare(sql).run(...args);
}

function count(sql: string, ...args: (string | number | null)[]): number {
  return (db.$sqlite.prepare(sql).get(...args) as { n: number }).n;
}

function workspace(id: string, folder: string): void {
  run(
    "INSERT INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES (?, ?, NULL, 'local', 'hybrid', '2026-11-27T00:00:00Z')",
    id,
    folder
  );
}

function session(id: string, ws: string, folder: string): void {
  run(
    `INSERT INTO agent_sessions (id, target_id, native_id, inferred, surface, workspace_id, machine_id, member_id, started_at, last_event_at, status, origin_path, worktree_path)
     VALUES (?, 'kiro', ?, 0, 'cli', ?, 'm', 'me', '2026-11-27T01:00:00Z', '2026-11-27T01:00:00Z', 'ended', ?, ?)`,
    id,
    id,
    ws,
    folder,
    `${folder}/.worktrees/x`
  );
  run(
    "INSERT INTO agent_events (id, session_id, seq, ts, type, native, path) VALUES (?, ?, 1, '2026-11-27T01:00:00Z', 'file.edit', 'x', ?)",
    `${id}-e1`,
    id,
    `${folder}/src/a.ts`
  );
  run(
    "INSERT INTO agent_events (id, session_id, seq, ts, type, native, path) VALUES (?, ?, 2, '2026-11-27T01:00:01Z', 'file.edit', 'x', 'src/relative.ts')",
    `${id}-e2`,
    id
  );
  run(
    "INSERT INTO agent_session_files (session_id, path, edits, first_at, last_at) VALUES (?, ?, 1, '2026-11-27T01:00:00Z', '2026-11-27T01:00:00Z')",
    id,
    `${folder}/src/a.ts`
  );
  run(
    "INSERT INTO agent_content (id, session_id, ts, kind, file, member_offset, member_length, line, size) VALUES (?, ?, '2026-11-27T01:00:00Z', 'prompt', '2026-11/x/0.ndjson.gz', 0, 1, 1, 1)",
    `${id}-c1`,
    id
  );
}

/** A rich source workspace and a nearly empty target, the way a moved repo looks. */
function seed(): void {
  workspace('shop-old', OLD);
  workspace('shop', NEW);
  session('s1', 'shop-old', OLD);
  session('s2', 'shop-old', OLD);
  session('t1', 'shop', NEW);
  addMemory(db, { text: 'Use pnpm for every script in this repo', type: 'convention', scope: 'repo', workspace: 'shop-old', method: 'user' });
  addMemory(db, { text: 'The checkout total is computed in cents', type: 'fact', scope: 'repo', workspace: 'shop-old', method: 'agent', status: 'pending' });
  addMemory(db, { text: 'A global habit that stays global', type: 'lesson', scope: 'global', method: 'user' });
  run(
    "INSERT INTO project_profiles (workspace, auto_json, summary, manual_summary, updated_at) VALUES ('shop-old', '{}', 'old summary', NULL, '2026-11-27T00:00:00Z')"
  );
  run("INSERT INTO workspace_content (workspace_id, state, updated_at) VALUES ('shop-old', 'off', '2026-11-27T00:00:00Z')");
  run(
    "INSERT INTO handoffs (id, workspace_id, branch, spec, status, auto_json, updated_at) VALUES ('h1', 'shop-old', 'main', '', 'ended', '{}', '2026-11-27T05:00:00Z')"
  );
  run(
    "INSERT INTO handoffs (id, workspace_id, branch, spec, status, auto_json, updated_at) VALUES ('h2', 'shop-old', 'feat/x', '', 'ended', '{}', '2026-11-27T06:00:00Z')"
  );
  run("INSERT INTO handoff_sessions (handoff_id, session_id) VALUES ('h1', 's1'), ('h2', 's2')");
  run("INSERT INTO handoff_cleared (workspace_id, branch, cleared_at) VALUES ('shop-old', '*', '2026-11-27T07:00:00Z')");
  run("INSERT INTO handoff_settings (workspace_id, inject, updated_at) VALUES ('shop-old', 'on', '2026-11-27T00:00:00Z')");
  run("INSERT INTO drift_events (id, workspace_id, machine_id, path, expected_hash, detected_by) VALUES ('d1', 'shop-old', 'm', 'AGENTS.md', 'a', 'detected')");
  run(
    "INSERT INTO drift_events (id, workspace_id, machine_id, path, expected_hash, detected_by) VALUES ('d2', 'shop-old', 'm', ?, 'a', 'detected')",
    `${OLD}/AGENTS.md`
  );
  run(
    "INSERT INTO sync_runs (id, workspace_id, machine_id, rules_version, content_mode, result, started_at) VALUES ('r1', 'shop-old', 'm', '1', 'hybrid', 'ok', '2026-11-27T00:00:00Z')"
  );
  run("INSERT INTO mcp_calls (id, ts, tool, workspace_id) VALUES ('c1', '2026-11-27T00:00:00Z', 'get_rules', 'shop-old')");
  run(
    "INSERT INTO managed_files (workspace_id, path, target_id, sync_run_id, scope, hash, status) VALUES ('shop-old', 'AGENTS.md', 'codex', 'r1', 'workspace', 'h', 'written')"
  );
  run("INSERT INTO hook_health (target_id, workspace_id, native) VALUES ('kiro', 'shop-old', 'agentSpawn')");
  run("INSERT INTO speckit_installs (workspace_id, integrations_json, extensions_json, indexed_at) VALUES ('shop-old', '[]', '[]', '2026-11-27T00:00:00Z')");
  run("INSERT INTO workspace_tools (workspace_id, tool_id, enabled, updated_at) VALUES ('shop-old', 'codegraph', 1, '2026-11-27T00:00:00Z')");
  run("INSERT INTO artifact_switches (kind, artifact_id, workspace_id, state, updated_at) VALUES ('rule', 'r-a', 'shop-old', 'off', '2026-11-27T00:00:00Z')");
  run(
    "INSERT INTO artifact_switch_changes (kind, artifact_id, workspace_id, from_state, to_state, source, machine_id, at) VALUES ('rule', 'r-a', 'shop-old', 'inherit', 'off', 'cli', 'm', '2026-11-27T00:00:00Z')"
  );
  run(
    "INSERT INTO spec_features (workspace_id, feature_id, stage, artifacts_json, updated_at) VALUES ('shop-old', '001-cart', 'plan', '[]', '2026-11-27T00:00:00Z')"
  );
  run(
    "INSERT INTO speckit_flow_overrides (workspace_id, feature_id, node_key, enabled, updated_at) VALUES ('shop-old', '001-cart', 'plan', 'off', '2026-11-27T00:00:00Z')"
  );
  run("INSERT INTO memory_settings (workspace_id, inject, updated_at) VALUES ('shop-old', 'on', '2026-11-27T00:00:00Z')");
  run("INSERT INTO memory_entities (id, kind, name, workspace) VALUES ('package:shop-old:web', 'package', 'web', 'shop-old')");
}

beforeEach(() => {
  dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-merge-')));
  db = openDatabase(path.join(dir, 'acc.db'));
});

afterEach(() => {
  closeDatabase(db);
  rmSync(dir, { recursive: true, force: true });
});

describe('planWorkspaceMerge', () => {
  it('counts the rows each category would move and changes nothing', () => {
    seed();
    const plan = planWorkspaceMerge(db, 'shop-old', 'shop');
    const by = Object.fromEntries(plan.categories.map((category) => [category.id, category]));
    expect(Object.keys(by)).toEqual([...MERGE_CATEGORIES]);
    expect(by.memories!.count).toBe(3);
    expect(by.profile!.count).toBe(2);
    expect(by.handoffs!.count).toBe(4);
    expect(by.sessions!.count).toBe(2);
    expect(by.sessions!.detail.agent_events).toBe(4);
    expect(by.drift!.count).toBe(2);
    expect(by.history!.count).toBe(2);
    expect(by.switches!.count).toBe(3);
    expect(by.speckit!.count).toBe(2);
    expect(plan.dropped.map((item) => item.table).sort()).toEqual(
      [
        'hook_health',
        'managed_files',
        'memory_edges',
        'memory_entities',
        'speckit_installs',
        'speckit_skills',
        'context_budget_snapshots',
        'context_budget_cache',
        'rule_audit_findings',
      ].sort()
    );
    expect(plan.dropped.find((item) => item.table === 'managed_files')!.rows).toBe(1);
    expect(plan.pathRewrite).toEqual({ from: OLD, to: NEW });
    expect(count("SELECT COUNT(*) AS n FROM agent_sessions WHERE workspace_id = 'shop-old'")).toBe(2);
  });

  it('lists a conflict only when both sides hold a row', () => {
    seed();
    expect(planWorkspaceMerge(db, 'shop-old', 'shop').conflicts).toEqual([]);
    run(
      "INSERT INTO project_profiles (workspace, auto_json, summary, manual_summary, updated_at) VALUES ('shop', '{}', 'new summary', NULL, '2026-11-28T00:00:00Z')"
    );
    run("INSERT INTO workspace_tools (workspace_id, tool_id, enabled, updated_at) VALUES ('shop', 'codegraph', 0, '2026-11-28T00:00:00Z')");
    const conflicts = planWorkspaceMerge(db, 'shop-old', 'shop').conflicts;
    expect(conflicts.map((item) => item.key).sort()).toEqual(['profile', 'tools']);
    expect(conflicts.find((item) => item.key === 'profile')!.category).toBe('profile');
  });

  it('rejects an unknown workspace and a merge into itself', () => {
    seed();
    expect(() => planWorkspaceMerge(db, 'nope', 'shop')).toThrow(/Unknown workspace/);
    expect(() => planWorkspaceMerge(db, 'shop', 'shop')).toThrow(/itself/);
  });

  it('knows every table that carries a workspace column', () => {
    const known = new Set<string>([...MERGE_DROPPED_TABLES, 'workspaces']);
    for (const category of planWorkspaceMerge(db, 'a', 'b', { schemaOnly: true }).categories)
      for (const table of Object.keys(category.detail)) known.add(table);
    const tables = db.$sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[];
    const missing: string[] = [];
    for (const { name } of tables) {
      if (/^(memory_fts|memory_vec|registry_fts)/.test(name)) continue;
      const columns = (db.$sqlite.prepare(`PRAGMA table_info("${name}")`).all() as { name: string }[]).map((column) => column.name);
      if ((columns.includes('workspace_id') || columns.includes('workspace') || columns.includes('origin_workspace')) && !known.has(name)) missing.push(name);
    }
    expect(missing).toEqual([]);
  });
});

describe('mergeWorkspace', () => {
  it('moves every category, rewrites paths, disables the source and reports a backup', () => {
    seed();
    const result = mergeWorkspace(db, 'shop-old', 'shop', { accHome: dir });
    expect(result.backup && existsSync(result.backup)).toBe(true);
    expect(readdirSync(path.join(dir, 'backup')).length).toBe(1);
    expect(result.disabledSource).toBe(true);
    expect(count("SELECT COUNT(*) AS n FROM agent_sessions WHERE workspace_id = 'shop'")).toBe(3);
    expect(count("SELECT COUNT(*) AS n FROM agent_sessions WHERE workspace_id = 'shop-old'")).toBe(0);
    const moved = db.$sqlite.prepare("SELECT origin_path AS o, worktree_path AS w FROM agent_sessions WHERE id = 's1'").get() as { o: string; w: string };
    expect(moved).toEqual({ o: NEW, w: `${NEW}/.worktrees/x` });
    expect((db.$sqlite.prepare("SELECT path FROM agent_events WHERE id = 's1-e1'").get() as { path: string }).path).toBe(`${NEW}/src/a.ts`);
    expect((db.$sqlite.prepare("SELECT path FROM agent_events WHERE id = 's1-e2'").get() as { path: string }).path).toBe('src/relative.ts');
    expect((db.$sqlite.prepare("SELECT path FROM agent_session_files WHERE session_id = 's1'").get() as { path: string }).path).toBe(`${NEW}/src/a.ts`);
    expect(count("SELECT COUNT(*) AS n FROM agent_content WHERE session_id = 's1'")).toBe(1);
    expect(count("SELECT COUNT(*) AS n FROM memories WHERE origin_workspace = 'shop' AND scope = 'repo'")).toBe(2);
    expect(count("SELECT COUNT(*) AS n FROM memories WHERE origin_workspace = 'shop-old'")).toBe(0);
    expect(count("SELECT COUNT(*) AS n FROM memories WHERE scope = 'global'")).toBe(1);
    expect(count("SELECT COUNT(*) AS n FROM project_profiles WHERE workspace = 'shop'")).toBe(1);
    expect(count("SELECT COUNT(*) AS n FROM workspace_content WHERE workspace_id = 'shop' AND state = 'off'")).toBe(1);
    expect(count("SELECT COUNT(*) AS n FROM handoffs WHERE workspace_id = 'shop'")).toBe(2);
    expect(count("SELECT COUNT(*) AS n FROM handoff_cleared WHERE workspace_id = 'shop'")).toBe(1);
    expect(count("SELECT COUNT(*) AS n FROM handoff_settings WHERE workspace_id = 'shop'")).toBe(1);
    expect(count("SELECT COUNT(*) AS n FROM handoff_sessions WHERE handoff_id IN (SELECT id FROM handoffs WHERE workspace_id = 'shop')")).toBe(2);
    expect((db.$sqlite.prepare("SELECT path FROM drift_events WHERE id = 'd2'").get() as { path: string }).path).toBe(`${NEW}/AGENTS.md`);
    expect((db.$sqlite.prepare("SELECT path FROM drift_events WHERE id = 'd1'").get() as { path: string }).path).toBe('AGENTS.md');
    expect(count("SELECT COUNT(*) AS n FROM sync_runs WHERE workspace_id = 'shop'")).toBe(1);
    expect(count("SELECT COUNT(*) AS n FROM mcp_calls WHERE workspace_id = 'shop'")).toBe(1);
    expect(count("SELECT COUNT(*) AS n FROM workspace_tools WHERE workspace_id = 'shop'")).toBe(1);
    expect(count("SELECT COUNT(*) AS n FROM artifact_switches WHERE workspace_id = 'shop'")).toBe(1);
    expect(count("SELECT COUNT(*) AS n FROM artifact_switch_changes WHERE workspace_id = 'shop'")).toBe(1);
    expect(count("SELECT COUNT(*) AS n FROM spec_features WHERE workspace_id = 'shop'")).toBe(1);
    expect(count("SELECT COUNT(*) AS n FROM speckit_flow_overrides WHERE workspace_id = 'shop'")).toBe(1);
    expect(count("SELECT COUNT(*) AS n FROM memory_settings WHERE workspace_id = 'shop'")).toBe(1);
    // Dropped tables are left on the source.
    expect(count("SELECT COUNT(*) AS n FROM managed_files WHERE workspace_id = 'shop-old'")).toBe(1);
    expect(count("SELECT COUNT(*) AS n FROM managed_files WHERE workspace_id = 'shop'")).toBe(0);
    expect(count("SELECT COUNT(*) AS n FROM workspaces WHERE id = 'shop-old' AND disabled_at IS NOT NULL")).toBe(1);
    expect(count("SELECT COUNT(*) AS n FROM workspaces WHERE id = 'shop' AND disabled_at IS NULL")).toBe(1);
  });

  it('keeps target load overrides, adds missing source overrides and invalidates the target budget cache', () => {
    seed();
    run("INSERT INTO workspace_load_overrides VALUES ('shop-old', 'rule', 'same', 'on-demand', 'old')");
    run("INSERT INTO workspace_load_overrides VALUES ('shop-old', 'skill', 'new', 'on-demand', 'old')");
    run("INSERT INTO workspace_load_overrides VALUES ('shop', 'rule', 'same', 'on-demand', 'target')");
    run("INSERT INTO context_budget_cache VALUES ('shop', 'fingerprint', 'now', '{}')");
    run("INSERT INTO context_budget_snapshots VALUES ('2026-01-01', 'shop-old', 'agent', 'rules', 10)");
    mergeWorkspace(db, 'shop-old', 'shop', { categories: ['switches'], accHome: dir });
    expect(count("SELECT COUNT(*) AS n FROM workspace_load_overrides WHERE workspace_id = 'shop' AND updated_at = 'target'")).toBe(1);
    expect(count("SELECT COUNT(*) AS n FROM workspace_load_overrides WHERE workspace_id = 'shop' AND artifact_id = 'new'")).toBe(1);
    expect(count("SELECT COUNT(*) AS n FROM workspace_load_overrides WHERE workspace_id = 'shop-old'")).toBe(0);
    expect(count("SELECT COUNT(*) AS n FROM context_budget_cache WHERE workspace_id = 'shop'")).toBe(0);
    expect(count("SELECT COUNT(*) AS n FROM context_budget_snapshots WHERE workspace_id = 'shop-old'")).toBe(1);
  });

  it('moves only the picked categories', () => {
    seed();
    const result = mergeWorkspace(db, 'shop-old', 'shop', { categories: ['memories', 'drift'], accHome: dir });
    expect(Object.keys(result.moved).sort()).toEqual(['drift', 'memories']);
    expect(count("SELECT COUNT(*) AS n FROM agent_sessions WHERE workspace_id = 'shop-old'")).toBe(2);
    expect(count("SELECT COUNT(*) AS n FROM drift_events WHERE workspace_id = 'shop'")).toBe(2);
    expect(count("SELECT COUNT(*) AS n FROM memories WHERE origin_workspace = 'shop'")).toBe(2);
    expect(count("SELECT COUNT(*) AS n FROM project_profiles WHERE workspace = 'shop-old'")).toBe(1);
    expect(() => mergeWorkspace(db, 'shop-old', 'shop', { categories: ['bogus' as never], accHome: dir })).toThrow(/category/);
  });

  it('keeps the source untouched with disableSource false', () => {
    seed();
    const result = mergeWorkspace(db, 'shop-old', 'shop', { disableSource: false, accHome: dir });
    expect(result.disabledSource).toBe(false);
    expect(count("SELECT COUNT(*) AS n FROM workspaces WHERE id = 'shop-old' AND disabled_at IS NULL")).toBe(1);
  });

  it('settles singleton conflicts both ways', () => {
    seed();
    run(
      "INSERT INTO project_profiles (workspace, auto_json, summary, manual_summary, updated_at) VALUES ('shop', '{}', 'new summary', NULL, '2026-11-28T00:00:00Z')"
    );
    run("INSERT INTO workspace_tools (workspace_id, tool_id, enabled, updated_at) VALUES ('shop', 'codegraph', 0, '2026-11-28T00:00:00Z')");
    run("INSERT INTO workspace_content (workspace_id, state, updated_at) VALUES ('shop', 'on', '2026-11-28T00:00:00Z')");
    mergeWorkspace(db, 'shop-old', 'shop', { accHome: dir });
    // Default: the target wins, the source row is consumed.
    expect((db.$sqlite.prepare("SELECT summary FROM project_profiles WHERE workspace = 'shop'").get() as { summary: string }).summary).toBe('new summary');
    expect(count("SELECT enabled AS n FROM workspace_tools WHERE workspace_id = 'shop'")).toBe(0);
    expect(count("SELECT COUNT(*) AS n FROM project_profiles WHERE workspace = 'shop-old'")).toBe(0);
    expect((db.$sqlite.prepare("SELECT state FROM workspace_content WHERE workspace_id = 'shop'").get() as { state: string }).state).toBe('on');
  });

  it('takes the source side when asked', () => {
    seed();
    run(
      "INSERT INTO project_profiles (workspace, auto_json, summary, manual_summary, updated_at) VALUES ('shop', '{}', 'new summary', NULL, '2026-11-28T00:00:00Z')"
    );
    run("INSERT INTO workspace_tools (workspace_id, tool_id, enabled, updated_at) VALUES ('shop', 'codegraph', 0, '2026-11-28T00:00:00Z')");
    run("INSERT INTO memory_settings (workspace_id, inject, updated_at) VALUES ('shop', 'off', '2026-11-28T00:00:00Z')");
    mergeWorkspace(db, 'shop-old', 'shop', { conflicts: { profile: 'source', tools: 'source', 'memory-settings': 'source' }, accHome: dir });
    expect((db.$sqlite.prepare("SELECT summary FROM project_profiles WHERE workspace = 'shop'").get() as { summary: string }).summary).toBe('old summary');
    expect(count("SELECT enabled AS n FROM workspace_tools WHERE workspace_id = 'shop'")).toBe(1);
    expect((db.$sqlite.prepare("SELECT inject FROM memory_settings WHERE workspace_id = 'shop'").get() as { inject: string }).inject).toBe('on');
  });

  it('merges a handoff thread that exists on both sides: the newer one wins and the session links are joined', () => {
    seed();
    run(
      "INSERT INTO handoffs (id, workspace_id, branch, spec, status, auto_json, updated_at) VALUES ('h9', 'shop', 'main', '', 'running', ?, '2026-11-27T09:00:00Z')",
      '{"new":1}'
    );
    run("INSERT INTO handoff_sessions (handoff_id, session_id) VALUES ('h9', 't1')");
    mergeWorkspace(db, 'shop-old', 'shop', { categories: ['handoffs'], accHome: dir });
    expect(count("SELECT COUNT(*) AS n FROM handoffs WHERE workspace_id = 'shop' AND branch = 'main'")).toBe(1);
    // The target thread is newer (09:00 vs 05:00): it keeps its own content and gains the source session.
    expect((db.$sqlite.prepare("SELECT auto_json AS a FROM handoffs WHERE id = 'h9'").get() as { a: string }).a).toBe('{"new":1}');
    expect(count("SELECT COUNT(*) AS n FROM handoff_sessions WHERE handoff_id = 'h9'")).toBe(2);
    expect(count("SELECT COUNT(*) AS n FROM handoffs WHERE workspace_id = 'shop-old'")).toBe(0);
  });

  it('dedupes memories: keeps the stronger one, links versions and never duplicates an active memory', () => {
    workspace('shop-old', OLD);
    workspace('shop', NEW);
    const weak = addMemory(db, {
      text: 'Always run pnpm test before a push',
      type: 'convention',
      scope: 'repo',
      workspace: 'shop',
      method: 'agent',
      status: 'pending',
    }).memory;
    const strong = addMemory(db, {
      text: 'Always run pnpm test before a push',
      type: 'convention',
      scope: 'repo',
      workspace: 'shop-old',
      method: 'user',
    }).memory;
    const same = addMemory(db, {
      text: 'Keep the dev server on port 3459',
      type: 'fact',
      scope: 'repo',
      workspace: 'shop-old',
      method: 'agent',
      status: 'pending',
    }).memory;
    const kept = addMemory(db, {
      text: 'Keep the dev server on port 3459',
      type: 'fact',
      scope: 'repo',
      workspace: 'shop',
      method: 'agent',
      status: 'pending',
    }).memory;
    const plan = planWorkspaceMerge(db, 'shop-old', 'shop');
    expect(plan.categories.find((category) => category.id === 'memories')!.detail.duplicates).toBe(2);
    const result = mergeWorkspace(db, 'shop-old', 'shop', { accHome: dir });
    expect(result.folded.memories).toBe(2);
    // The user's active memory survives, the pending target copy is superseded by it.
    expect(getMemory(db, strong.id)!.status).toBe('active');
    expect(getMemory(db, strong.id)!.originWorkspace).toBe('shop');
    expect(getMemory(db, weak.id)!.status).toBe('superseded');
    expect(getMemory(db, weak.id)!.supersededBy).toBe(strong.id);
    expect(count('SELECT COUNT(*) AS n FROM memory_versions WHERE memory_id = ?', strong.id)).toBeGreaterThanOrEqual(2);
    // Two pending copies: the one already in the target stays, the source one folds in, nothing becomes active.
    expect(getMemory(db, kept.id)!.status).toBe('pending');
    expect(getMemory(db, same.id)!.status).toBe('superseded');
    expect(getMemory(db, same.id)!.supersededBy).toBe(kept.id);
    expect(count("SELECT COUNT(*) AS n FROM memories WHERE status = 'active' AND origin_workspace = 'shop' AND text = ?", strong.text)).toBe(1);
  });

  it('keeps pending memories pending', () => {
    seed();
    mergeWorkspace(db, 'shop-old', 'shop', { categories: ['memories'], accHome: dir });
    expect(count("SELECT COUNT(*) AS n FROM memories WHERE origin_workspace = 'shop' AND status = 'pending'")).toBe(1);
    expect(count("SELECT COUNT(*) AS n FROM memories WHERE origin_workspace = 'shop' AND status = 'active'")).toBe(1);
  });

  it('is idempotent: the second run finds nothing to move', () => {
    seed();
    mergeWorkspace(db, 'shop-old', 'shop', { accHome: dir });
    const snapshot = JSON.stringify(
      ['agent_sessions', 'agent_events', 'memories', 'handoffs', 'drift_events', 'project_profiles'].map((table) =>
        db.$sqlite.prepare(`SELECT * FROM ${table} ORDER BY 1`).all()
      )
    );
    const plan = planWorkspaceMerge(db, 'shop-old', 'shop');
    expect(plan.categories.every((category) => category.count === 0)).toBe(true);
    const again = mergeWorkspace(db, 'shop-old', 'shop', { accHome: dir });
    expect(Object.values(again.moved).every((n) => n === 0)).toBe(true);
    expect(
      JSON.stringify(
        ['agent_sessions', 'agent_events', 'memories', 'handoffs', 'drift_events', 'project_profiles'].map((table) =>
          db.$sqlite.prepare(`SELECT * FROM ${table} ORDER BY 1`).all()
        )
      )
    ).toBe(snapshot);
  });

  it('rolls everything back when a step fails', () => {
    seed();
    const before = JSON.stringify(
      ['agent_sessions', 'agent_events', 'memories', 'handoffs', 'drift_events', 'project_profiles', 'workspaces'].map((table) =>
        db.$sqlite.prepare(`SELECT * FROM ${table} ORDER BY 1`).all()
      )
    );
    expect(() =>
      mergeWorkspace(db, 'shop-old', 'shop', {
        accHome: dir,
        onStep: (category) => {
          if (category === 'drift') throw new Error('boom');
        },
      })
    ).toThrow('boom');
    expect(db.$sqlite.isTransaction).toBe(false);
    expect(
      JSON.stringify(
        ['agent_sessions', 'agent_events', 'memories', 'handoffs', 'drift_events', 'project_profiles', 'workspaces'].map((table) =>
          db.$sqlite.prepare(`SELECT * FROM ${table} ORDER BY 1`).all()
        )
      )
    ).toBe(before);
    // The backup was taken before the failure.
    expect(readdirSync(path.join(dir, 'backup')).length).toBe(1);
  });
});

describe('rewriteWorkspacePath', () => {
  it('rewrites the folder itself and everything below it', () => {
    expect(rewriteWorkspacePath('/a/old', '/a/old', '/b/new')).toBe('/b/new');
    expect(rewriteWorkspacePath('/a/old/src/x.ts', '/a/old', '/b/new')).toBe('/b/new/src/x.ts');
    expect(rewriteWorkspacePath('/a/old/', '/a/old', '/b/new')).toBe('/b/new/');
  });

  it('does not touch a sibling that only shares the prefix, or a relative path', () => {
    expect(rewriteWorkspacePath('/a/old-other/x', '/a/old', '/b/new')).toBe('/a/old-other/x');
    expect(rewriteWorkspacePath('src/x.ts', '/a/old', '/b/new')).toBe('src/x.ts');
  });

  it('compares Windows paths ignoring case and separators, and keeps the target style', () => {
    expect(rewriteWorkspacePath('C:\\Work\\Old\\src\\x.ts', 'c:/work/old', 'D:\\Repos\\New')).toBe('D:\\Repos\\New\\src\\x.ts');
    expect(rewriteWorkspacePath('c:/work/old/src/x.ts', 'C:\\Work\\Old', 'D:/Repos/New')).toBe('D:/Repos/New/src/x.ts');
  });

  it('is case sensitive for POSIX paths unless told otherwise', () => {
    expect(rewriteWorkspacePath('/A/Old/x', '/a/old', '/b/new', false)).toBe('/A/Old/x');
    expect(rewriteWorkspacePath('/A/Old/x', '/a/old', '/b/new', true)).toBe('/b/new/x');
  });
});
