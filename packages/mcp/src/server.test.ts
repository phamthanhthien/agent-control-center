import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport, getDefaultEnvironment } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterEach, describe, expect, it } from 'vitest';
import { closeDatabase, listMcpCalls, openDatabase } from '@acc/db';
import { artifactIdsOf } from './telemetry.js';
import { workflowStatus } from './tools.js';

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
      .run(root);
    closeDatabase(seed);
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
