import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport, getDefaultEnvironment } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterEach, describe, expect, it } from 'vitest';
import { loadRegistry } from '@acc/core';
import { closeDatabase, listMcpCalls, openDatabase, repoRootOf, setSwitch } from '@acc/db';
import { artifactIdsOf } from './telemetry.js';
import { searchContent, toolOf, workflowStatus } from './tools.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const server = path.join(root, 'packages/mcp/dist/index.js');
let client: Client | undefined;

afterEach(async () => {
  await client?.close();
  client = undefined;
});

describe('MCP tool contract', () => {
  it('spawns the server and calls get_rules, get_skill, and list_prompts', async () => {
    // Temp ACC_HOME with a database that already knows this repo as a workspace.
    const accHome = mkdtempSync(path.join(tmpdir(), 'acc-mcp-'));
    const seed = openDatabase(path.join(accHome, 'acc.db'));
    seed.$sqlite
      .prepare(
        "INSERT INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES ('acc', ?, NULL, 'local', 'hybrid', '2026-11-01T00:00:00Z')"
      )
      // A linked worktree resolves to its main checkout, so that is the folder the server registers.
      .run(repoRootOf(root) ?? root);
    closeDatabase(seed);
    // Calls are logged only while the telemetry switch is on.
    writeFileSync(path.join(accHome, 'telemetry.on'), '{}');
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [server],
      cwd: root,
      env: { ...getDefaultEnvironment(), ACC_HOME: accHome },
      stderr: 'pipe',
    });
    client = new Client({ name: 'acc-test', version: '0.0.0' });
    await client.connect(transport);
    const rules = await client.callTool({ name: 'get_rules', arguments: { path: 'registry/rules/base/line-endings.md' } });
    const skill = await client.callTool({ name: 'get_skill', arguments: { id: 'daily-report' } });
    const prompts = await client.callTool({ name: 'list_prompts', arguments: {} });
    const constitution = await client.callTool({ name: 'get_constitution', arguments: {} });
    const workflow = await client.callTool({ name: 'get_workflow', arguments: {} });
    const status = await client.callTool({ name: 'sync_status', arguments: {} });
    const wf = await client.callTool({ name: 'workflow_status', arguments: {} });
    const resources = await client.listResources();
    const rulesText = JSON.stringify(rules);
    expect(rulesText).toContain('line-endings');
    expect(JSON.stringify(skill)).toContain('daily-report');
    expect(JSON.stringify(prompts)).toContain('plan-review');
    expect(JSON.stringify(constitution)).toContain('Constitution');
    expect(JSON.stringify(workflow)).toContain('finalize');
    expect(JSON.stringify(status)).toContain('rulesVersion');
    expect(JSON.stringify(wf)).toContain('features');
    const db = openDatabase(path.join(accHome, 'acc.db'));
    const calls = await listMcpCalls(db, {});
    closeDatabase(db);
    const getRulesCall = calls.find((call) => call.tool === 'get_rules');
    expect(getRulesCall).toMatchObject({ clientName: 'acc-test', clientVersion: '0.0.0', workspaceId: 'acc' });
    expect(getRulesCall?.argKeysJson).toBe('["path"]');
    expect(getRulesCall?.artifactIdsJson).toContain('line-endings');
    expect(getRulesCall?.durationMs).toBeGreaterThanOrEqual(0);
    expect(calls.map((call) => call.tool)).toEqual(expect.arrayContaining(['get_skill', 'list_prompts', 'workflow_status', 'sync_status']));
    expect(JSON.stringify(calls)).not.toContain('registry/rules/base');
    const listed = JSON.stringify(resources);
    expect(listed).toContain('acc://rules/line-endings');
    expect(listed).toContain('acc://skills/daily-report');
    expect(listed).toContain('acc://constitution');
  });
});

describe('artifactIdsOf', () => {
  it('reads rule, skill and prompt ids and ignores errors', () => {
    expect(artifactIdsOf('get_rules', {}, { rules: [{ id: 'a' }, { id: 'b' }] })).toEqual(['a', 'b']);
    expect(artifactIdsOf('get_skill', {}, { name: 's' })).toEqual(['s']);
    expect(artifactIdsOf('get_prompt', {}, { id: 'p' })).toEqual(['p']);
    expect(artifactIdsOf('get_skill', {}, { error: 'unknown skill x' })).toEqual([]);
    expect(artifactIdsOf('search', {}, { hits: [] })).toEqual([]);
  });
});

describe('workflowStatus', () => {
  it('reports stages and the feature the branch points at', () => {
    const repo = mkdtempSync(path.join(tmpdir(), 'acc-wf-'));
    execFileSync('git', ['init', '-q', '-b', 'feature/005-account-address'], { cwd: repo });
    mkdirSync(path.join(repo, 'specs', '005-account-address'), { recursive: true });
    writeFileSync(path.join(repo, 'specs', '005-account-address', 'spec.md'), '# Feature Specification: Account address\n');
    writeFileSync(path.join(repo, 'specs', '005-account-address', 'tasks.md'), '- [x] T001 a\n- [ ] T002 b\n');
    const previous = process.env.ACC_HOME;
    process.env.ACC_HOME = mkdtempSync(path.join(tmpdir(), 'acc-wf-home-'));
    try {
      const status = workflowStatus(repo);
      expect(status.branch).toBe('feature/005-account-address');
      expect(status.current).toBe('005-account-address');
      expect(status.features).toHaveLength(1);
      expect(status.features[0]).toMatchObject({ stage: 'implement', tasksDone: 1, tasksTotal: 2 });
    } finally {
      if (previous === undefined) delete process.env.ACC_HOME;
      else process.env.ACC_HOME = previous;
    }
  });
});

describe('MCP --workspace', () => {
  it('leaves out rules and skills that are switched off for that workspace only', async () => {
    const fixture = mkdtempSync(path.join(tmpdir(), 'acc-mcp-root-'));
    const accHome = mkdtempSync(path.join(tmpdir(), 'acc-mcp-home-'));
    const put = (file: string, text: string) => {
      mkdirSync(path.dirname(path.join(fixture, file)), { recursive: true });
      writeFileSync(path.join(fixture, file), text);
    };
    put('acc.config.yaml', 'schemaVersion: 1\nrulesVersion: 1.0.0\nowner: me\nsource: { type: local, path: . }\n');
    put('registry/rules/a.md', '---\nid: docs-english\ntitle: Docs\nactivation: always\n---\nWrite docs in English.\n');
    put('registry/rules/b.md', '---\nid: locked-one\ntitle: Locked\nactivation: always\ncritical: true\nlocked: true\n---\nAlways.\n');
    put('registry/skills/daily-report/SKILL.md', '---\nname: daily-report\ndescription: Report\n---\nDo it.\n');
    const db = openDatabase(path.join(accHome, 'acc.db'));
    const context = { source: 'cli' as const, machineId: 'test' };
    setSwitch(db, { kind: 'rule', id: 'docs-english', workspaceId: 'alpha', state: 'off' }, context);
    setSwitch(db, { kind: 'rule', id: 'locked-one', workspaceId: 'alpha', state: 'off' } as never, context);
    setSwitch(db, { kind: 'skill', id: 'daily-report', workspaceId: 'alpha', state: 'off' }, context);
    closeDatabase(db);
    const connect = async (args: string[]) => {
      const transport = new StdioClientTransport({
        command: process.execPath,
        args: [server, ...args],
        cwd: fixture,
        env: { ...getDefaultEnvironment(), ACC_HOME: accHome },
        stderr: 'pipe',
      });
      const next = new Client({ name: 'acc-test', version: '0.0.0' });
      await next.connect(transport);
      return next;
    };
    const scoped = await connect(['--workspace', 'alpha']);
    const rules = JSON.stringify(await scoped.callTool({ name: 'get_rules', arguments: {} }));
    expect(rules).not.toContain('docs-english');
    expect(rules).toContain('locked-one');
    expect(JSON.stringify(await scoped.callTool({ name: 'get_skill', arguments: { id: 'daily-report' } }))).toContain('unknown skill');
    expect(JSON.stringify(await scoped.callTool({ name: 'list_prompts', arguments: {} }))).not.toContain('daily-report');
    expect(JSON.stringify(await scoped.callTool({ name: 'search', arguments: { query: 'English' } }))).not.toContain('docs-english');
    expect(JSON.stringify(await scoped.listResources())).not.toContain('acc://rules/docs-english');
    await scoped.close();
    const other = await connect(['--workspace', 'beta']);
    expect(JSON.stringify(await other.callTool({ name: 'get_rules', arguments: {} }))).toContain('docs-english');
    await other.close();
    const plain = await connect([]);
    expect(JSON.stringify(await plain.callTool({ name: 'get_rules', arguments: {} }))).toContain('docs-english');
    expect(JSON.stringify(await plain.callTool({ name: 'get_skill', arguments: { id: 'daily-report' } }))).toContain('Do it');
    await plain.close();
  });
});

describe('search tool', () => {
  it('returns descriptions and snippets, filters by kind, and follows switches', () => {
    const fixture = mkdtempSync(path.join(tmpdir(), 'acc-search-root-'));
    const accHome = mkdtempSync(path.join(tmpdir(), 'acc-search-home-'));
    const put = (file: string, text: string) => {
      mkdirSync(path.dirname(path.join(fixture, file)), { recursive: true });
      writeFileSync(path.join(fixture, file), text);
    };
    put('acc.config.yaml', 'schemaVersion: 1\nrulesVersion: 1.0.0\nowner: me\nsource: { type: local, path: . }\n');
    put('registry/rules/a.md', '---\nid: ui-rule\ntitle: UI rule\ndescription: Quy tắc thiết kế giao diện\nactivation: always\n---\nKeep the design simple.\n');
    put('registry/skills/ui-skill/SKILL.md', '---\nname: ui-skill\ndescription: Thiết kế giao diện đẹp\n---\nUse a design system.\n');
    const previous = process.env.ACC_HOME;
    process.env.ACC_HOME = accHome;
    try {
      const both = searchContent(fixture, 'thiet ke').hits;
      expect(both.map((hit) => hit.id).sort()).toEqual(['ui-rule', 'ui-skill']);
      const skill = both.find((hit) => hit.id === 'ui-skill');
      expect(skill).toMatchObject({ kind: 'skill', title: 'ui-skill', description: 'Thiết kế giao diện đẹp' });
      expect(skill?.snippet).not.toBe('');
      expect(both.find((hit) => hit.id === 'ui-rule')?.description).toBe('Quy tắc thiết kế giao diện');
      expect(searchContent(fixture, 'design', 'skill').hits.map((hit) => hit.id)).toEqual(['ui-skill']);
      expect(searchContent(fixture, 'THIẾT KẾ', 'rule').hits.map((hit) => hit.id)).toEqual(['ui-rule']);
      expect(searchContent(fixture, '').hits).toEqual([]);

      const db = openDatabase(path.join(accHome, 'acc.db'));
      const context = { source: 'cli' as const, machineId: 'test' };
      setSwitch(db, { kind: 'skill', id: 'ui-skill', workspaceId: 'alpha', state: 'off' }, context);
      closeDatabase(db);
      expect(searchContent(fixture, 'design', undefined, { workspaceId: 'alpha' }).hits.map((hit) => hit.id)).toEqual(['ui-rule']);
      expect(searchContent(fixture, 'design', undefined, { workspaceId: 'beta' }).hits).toHaveLength(2);
    } finally {
      if (previous === undefined) delete process.env.ACC_HOME;
      else process.env.ACC_HOME = previous;
    }
  });
});

describe('project design skill', () => {
  it('search returns acc-dashboard-design with its description for the ACC workspace only', () => {
    const accHome = mkdtempSync(path.join(tmpdir(), 'acc-design-home-'));
    const previous = process.env.ACC_HOME;
    process.env.ACC_HOME = accHome;
    try {
      expect(loadRegistry(root).rules.find((rule) => rule.id === 'acc-dashboard-design')?.workspaceId).toBe('agent-control-center');
      const hit = searchContent(root, 'dashboard design', undefined, { workspaceId: 'agent-control-center' }).hits.find(
        (item) => item.id === 'acc-dashboard-design'
      );
      expect(hit).toMatchObject({
        kind: 'rule',
        title: 'ACC dashboard design',
        description: 'Use when changing the ACC dashboard UI (apps/dashboard, packages/ui): components, layout, colors, motion, copy.',
      });
      expect(hit?.snippet).not.toBe('');
      expect(searchContent(root, 'dashboard design', undefined, { workspaceId: 'other-repo' }).hits.map((item) => item.id)).not.toContain(
        'acc-dashboard-design'
      );
    } finally {
      if (previous === undefined) delete process.env.ACC_HOME;
      else process.env.ACC_HOME = previous;
    }
  });
});

describe('handoff tools', () => {
  it('save_handoff and resume_context round-trip through the server and redact secrets', async () => {
    const accHome = mkdtempSync(path.join(tmpdir(), 'acc-mcp-handoff-'));
    const repo = realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-mcp-handoff-repo-')));
    execFileSync('git', ['init', '-q', '-b', 'feature/update'], { cwd: repo });
    writeFileSync(path.join(repo, 'acc.config.yaml'), 'schemaVersion: 1\nrulesVersion: 1.0.0\nowner: me\nsource: { type: local, path: . }\n');
    mkdirSync(path.join(repo, 'registry', 'rules'), { recursive: true });
    const seed = openDatabase(path.join(accHome, 'acc.db'));
    seed.$sqlite
      .prepare(
        "INSERT INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES ('app', ?, NULL, 'local', 'hybrid', '2026-11-01T00:00:00Z')"
      )
      .run(repo);
    seed.$sqlite
      .prepare(
        "INSERT INTO memories (id, text, text_norm, type, scope, origin_workspace, status, confidence, strength, count, pinned, stale, conflict, version, origin_method, created_at, updated_at) VALUES ('01EXPORT', 'The export button reuses the shared table component', 'x', 'decision', 'repo', 'app', 'pending', 0.7, 1, 1, 0, 0, 0, 1, 'llm', '2026-11-20T00:00:00Z', '2026-11-20T00:00:00Z')"
      )
      .run();
    seed.$sqlite
      .prepare(
        "INSERT INTO memories (id, text, text_norm, type, scope, origin_workspace, status, confidence, strength, count, pinned, stale, conflict, version, origin_method, created_at, updated_at) VALUES ('01CONFIRMED', 'The export button is covered by a Playwright test', 'x', 'decision', 'repo', 'app', 'active', 0.9, 1, 1, 0, 0, 0, 1, 'user', '2026-11-20T00:00:00Z', '2026-11-20T00:00:00Z')"
      )
      .run();
    seed.$sqlite.prepare("INSERT INTO memory_fts (rowid, text, entities) SELECT rowid, lower(text), '' FROM memories").run();
    closeDatabase(seed);
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [server],
      cwd: repo,
      env: { ...getDefaultEnvironment(), ACC_HOME: accHome },
      stderr: 'pipe',
    });
    client = new Client({ name: 'kiro-cli', version: '2.27.1' });
    await client.connect(transport);
    const call = async (name: string, args: Record<string, unknown> = {}) =>
      JSON.parse(((await client!.callTool({ name, arguments: args })) as { content: { text: string }[] }).content[0]!.text) as Record<string, unknown>;
    const tools = JSON.stringify(await client.listTools());
    expect(tools).toContain('resume_context');
    expect(tools).toContain('save_handoff');
    expect(tools).toContain('run_command');
    expect(tools).toContain('read_run_output');
    for (const name of ['start_session', 'send_to_session', 'get_session_result', 'list_child_sessions']) expect(tools).toContain(name);
    // Outside a session of the Agents page there is nothing to run for.
    expect(await call('run_command', { id: 'test' })).toMatchObject({ error: expect.stringContaining('Agents page') });
    expect(await call('start_session', { agent: 'kiro', prompt: 'x' })).toMatchObject({ error: expect.stringContaining('Agents page') });
    expect(await call('list_child_sessions', {})).toMatchObject({ error: expect.stringContaining('Agents page') });
    expect(await call('resume_context')).toMatchObject({ found: false });
    const secret = `ghp_${'x'.repeat(36)}`;
    expect(
      await call('save_handoff', { goal: `Ship the export button ${secret}`, next: 'Write the tests', decisions: 'Use the existing table' })
    ).toMatchObject({ saved: true });
    const resumed = JSON.stringify(await call('resume_context'));
    expect(resumed).toContain('"found":true');
    expect(resumed).toContain('Ship the export button');
    expect(resumed).toContain('Write the tests');
    expect(resumed).not.toContain(secret);
    expect(resumed).toContain('feature/update');
    // The three-line summary comes first, ahead of the full brief.
    expect(resumed.startsWith('{"found":true,"summary":"Mục tiêu: Ship the export button')).toBe(true);
    expect(resumed).toContain('Việc tiếp theo: Write the tests');
    // The confirmed memories that fit the thread come with it, a pending one does not, and the call is logged as a recall.
    const memories = (await call('resume_context')) as { memories?: { id: string; label?: string; status: string }[] };
    expect(memories.memories).toEqual([expect.objectContaining({ id: '01CONFIRMED', status: 'active' })]);
    // memory_search: confirmed only by default; includePending adds the unconfirmed one, marked.
    const plain = (await call('memory_search', { query: 'export button' })) as { memories: { id: string }[] };
    expect(plain.memories.map((item) => item.id)).toEqual(['01CONFIRMED']);
    const withPending = (await call('memory_search', { query: 'export button', includePending: true })) as { memories: { id: string; label?: string }[] };
    expect(withPending.memories).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: '01CONFIRMED' }), expect.objectContaining({ id: '01EXPORT', label: 'chưa xác nhận' })])
    );
    const logged = openDatabase(path.join(accHome, 'acc.db'));
    expect((logged.$sqlite.prepare("SELECT COUNT(*) AS n FROM memory_recalls WHERE path = 'resume_context'").get() as { n: number }).n).toBeGreaterThan(0);
    closeDatabase(logged);
    // Handoff off for the workspace: nothing is saved, nothing is returned.
    const db = openDatabase(path.join(accHome, 'acc.db'));
    db.$sqlite.prepare("INSERT INTO handoff_settings (workspace_id, enabled, updated_at) VALUES ('app', 'off', '2026-11-27T00:00:00Z')").run();
    closeDatabase(db);
    expect(await call('resume_context')).toMatchObject({ found: false });
    expect(await call('save_handoff', { goal: 'x' })).toMatchObject({ saved: false });
  });
});

describe('memory tools', () => {
  it('saves, searches and forgets through the server, scoped to the repo, and never leaks a secret', async () => {
    const accHome = mkdtempSync(path.join(tmpdir(), 'acc-mcp-memory-'));
    const repo = realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-mcp-memory-repo-')));
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: repo });
    writeFileSync(path.join(repo, 'acc.config.yaml'), 'schemaVersion: 1\nrulesVersion: 1.0.0\nowner: me\nsource: { type: local, path: . }\n');
    mkdirSync(path.join(repo, 'registry', 'rules'), { recursive: true });
    const seed = openDatabase(path.join(accHome, 'acc.db'));
    seed.$sqlite
      .prepare(
        "INSERT INTO workspaces (id, path, profile_id, delivery, content_mode, updated_at) VALUES ('app', ?, NULL, 'local', 'hybrid', '2026-11-01T00:00:00Z')"
      )
      .run(repo);
    // A memory a person wrote earlier, one from another repo, and a global one.
    const now = '2026-11-20T00:00:00.000Z';
    const insert = seed.$sqlite.prepare(
      "INSERT INTO memories (id, text, text_norm, type, scope, origin_workspace, status, confidence, strength, count, pinned, stale, conflict, version, origin_method, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'active', 1, 1, 1, 0, 0, 0, 1, 'user', ?, ?)"
    );
    insert.run('01OLDOWN', 'Hydration errors in Apollo go away when the provider is a client component', 'x1', 'fix', 'repo', 'app', now, now);
    insert.run('01OTHER', 'Hydration errors in the seller table need suppressHydrationWarning', 'x2', 'fix', 'repo', 'other', now, now);
    insert.run('01GLOBAL', 'Hydration problems usually mean server and client render different markup', 'x3', 'lesson', 'global', null, now, now);
    seed.$sqlite.prepare("INSERT INTO memory_fts (rowid, text, entities) SELECT rowid, lower(text), '' FROM memories").run();
    // A running Kiro session of this repo, and an older Cursor one: a saved memory names the Kiro session as its source.
    const stamp = new Date().toISOString();
    const session = seed.$sqlite.prepare(
      "INSERT INTO agent_sessions (id, target_id, native_id, inferred, surface, workspace_id, machine_id, member_id, started_at, last_event_at, status, turns) VALUES (?, ?, ?, 0, 'cli', 'app', 'm1', 'me', ?, ?, 'running', ?)"
    );
    session.run('01SESSIONKIRO', 'kiro', 'native-kiro', stamp, stamp, 4);
    session.run('01SESSIONCURSOR', 'cursor', 'native-cursor', stamp, stamp, 2);
    closeDatabase(seed);
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [server],
      cwd: repo,
      env: { ...getDefaultEnvironment(), ACC_HOME: accHome },
      stderr: 'pipe',
    });
    client = new Client({ name: 'kiro-cli', version: '2.27.1' });
    await client.connect(transport);
    const call = async (name: string, args: Record<string, unknown> = {}) =>
      JSON.parse(((await client!.callTool({ name, arguments: args })) as { content: { text: string }[] }).content[0]!.text) as Record<string, unknown>;
    const tools = JSON.stringify(await client.listTools());
    for (const name of ['memory_search', 'memory_save', 'memory_forget']) expect(tools).toContain(name);

    const found = (await call('memory_search', { query: 'hydration error' })) as {
      memories: { id: string; repo?: string; type: string; confidence: number }[];
    };
    expect(found.memories.map((item) => item.id).sort()).toEqual(['01GLOBAL', '01OLDOWN']);
    expect(found.memories[0]).toMatchObject({ id: '01OLDOWN', type: 'fix', repo: 'app', confidence: 1, status: 'active', source: 'user' });

    const secret = `ghp_${'z'.repeat(36)}`;
    const saved = await call('memory_save', { text: `Deploys fail when ${secret} is missing, set it in CI`, type: 'fix' });
    expect(saved).toMatchObject({ saved: true, action: 'created', type: 'fix', scope: 'repo', status: 'active' });
    const sourced = openDatabase(path.join(accHome, 'acc.db'));
    const source = sourced.$sqlite.prepare('SELECT session_id, turn_index, method FROM memory_sources WHERE memory_id = ?').get(String(saved.id)) as {
      session_id: string | null;
      turn_index: number | null;
      method: string;
    };
    closeDatabase(sourced);
    expect(source).toEqual({ session_id: '01SESSIONKIRO', turn_index: 4, method: 'agent' });
    expect(JSON.stringify(await call('memory_search', { query: 'deploys fail' }))).not.toContain(secret);
    expect(await call('memory_save', { text: 'x'.repeat(400) })).toMatchObject({ saved: false });
    expect(await call('memory_save', { text: 'Deploys fail when a token is missing, set it in CI', type: 'fix' })).toMatchObject({ saved: true });

    // The agent may remove what it saved itself; for anything else it only proposes.
    expect(await call('memory_forget', { id: String(saved.id) })).toMatchObject({ forgotten: true });
    expect(await call('memory_forget', { id: '01OLDOWN' })).toMatchObject({ forgotten: false, proposed: true });
    expect(await call('memory_forget', { id: 'nope' })).toMatchObject({ forgotten: false });
    // The block printed at session start names a memory by its first characters: that flags it too.
    expect(await call('memory_forget', { id: 'mem:01GLOBA' })).toMatchObject({ forgotten: false, proposed: true, id: '01GLOBAL' });
    expect(JSON.stringify(await call('memory_search', { query: 'deploys fail' }))).not.toContain(String(saved.id));

    const check = openDatabase(path.join(accHome, 'acc.db'));
    const proposed = check.$sqlite.prepare("SELECT status, delete_proposed_at FROM memories WHERE id = '01OLDOWN'").get() as {
      status: string;
      delete_proposed_at: string | null;
    };
    const recalls = check.$sqlite.prepare("SELECT COUNT(*) AS n FROM memory_recalls WHERE path = 'mcp-search'").get() as { n: number };
    // The recall log names the running session of this client's tool, and the memory's last use moved.
    const logged = check.$sqlite.prepare("SELECT DISTINCT session_id FROM memory_recalls WHERE path = 'mcp-search'").all() as { session_id: string | null }[];
    expect(logged).toEqual([{ session_id: '01SESSIONKIRO' }]);
    expect(
      (check.$sqlite.prepare("SELECT last_used_at FROM memories WHERE id = '01OLDOWN'").get() as { last_used_at: string | null }).last_used_at
    ).not.toBeNull();
    closeDatabase(check);
    expect(proposed).toMatchObject({ status: 'active' });
    expect(proposed.delete_proposed_at).not.toBeNull();
    expect(recalls.n).toBeGreaterThan(0);

    // Memory off for the repo: nothing is returned and nothing is saved.
    const off = openDatabase(path.join(accHome, 'acc.db'));
    off.$sqlite.prepare("INSERT INTO memory_settings (workspace_id, enabled, updated_at) VALUES ('app', 'off', '2026-11-27T00:00:00Z')").run();
    closeDatabase(off);
    expect(await call('memory_search', { query: 'hydration' })).toMatchObject({ memories: [] });
    expect(await call('memory_save', { text: 'This should not be stored at all' })).toMatchObject({ saved: false });
  });
});

describe('MCP without --workspace', () => {
  const connect = async (cwd: string, accHome: string) => {
    const transport = new StdioClientTransport({
      command: process.execPath,
      // The way an IDE starts it: `acc mcp serve` without --workspace, in a folder that is not the ACC checkout.
      args: [path.join(root, 'packages/cli/bin/acc.js'), 'mcp', 'serve'],
      cwd,
      env: { ...getDefaultEnvironment(), ACC_HOME: accHome },
      stderr: 'pipe',
    });
    client = new Client({ name: 'acc-test', version: '0.0.0' });
    await client.connect(transport);
    return client;
  };

  it('works out the repo per request, registers a repo that was never synced, and answers global-only outside git', async () => {
    const accHome = mkdtempSync(path.join(tmpdir(), 'acc-user-home-'));
    closeDatabase(openDatabase(path.join(accHome, 'acc.db')));
    writeFileSync(path.join(accHome, 'machine.yaml'), `machineId: test\nmemberId: me\nplatform: test\nhostname: test\naccPath: ${JSON.stringify(root)}\n`);
    const repo = realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-never-')));
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: repo });
    const inRepo = await connect(repo, accHome);
    expect(JSON.stringify(await inRepo.callTool({ name: 'resume_context', arguments: {} }))).toContain('found');
    await inRepo.close();
    client = undefined;
    const db = openDatabase(path.join(accHome, 'acc.db'));
    const rows = db.$sqlite.prepare('SELECT id, path FROM workspaces').all() as { id: string; path: string }[];
    closeDatabase(db);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.path).toBe(repo);

    const loose = realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-nogit-')));
    const outside = await connect(loose, accHome);
    expect(JSON.stringify(await outside.callTool({ name: 'resume_context', arguments: {} }))).toContain('No git repository');
    expect(JSON.stringify(await outside.callTool({ name: 'save_handoff', arguments: { goal: 'x' } }))).toContain('No git repository');
  });
});

describe('toolOf', () => {
  it('knows kiro-cli by the name of its predecessor, so its recalls get a session', () => {
    expect(toolOf('Q DEV CLI')).toEqual({ tool: 'kiro', surface: 'cli' });
    expect(toolOf('kiro')).toEqual({ tool: 'kiro', surface: undefined });
    expect(toolOf('cursor-vscode')).toEqual({ tool: 'cursor' });
    expect(toolOf('something-else')).toEqual({});
  });
});
