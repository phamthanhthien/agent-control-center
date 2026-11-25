import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterEach, describe, expect, it } from 'vitest';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const server = path.join(root, 'packages/mcp/dist/index.js');
let client: Client | undefined;

afterEach(async () => {
  await client?.close();
  client = undefined;
});

describe('MCP tool contract', () => {
  it('spawns the server and calls get_rules, get_skill, and list_prompts', async () => {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [server],
      cwd: root,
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
    const resources = await client.listResources();
    const rulesText = JSON.stringify(rules);
    expect(rulesText).toContain('line-endings');
    expect(JSON.stringify(skill)).toContain('daily-report');
    expect(JSON.stringify(prompts)).toContain('plan-review');
    expect(JSON.stringify(constitution)).toContain('Constitution');
    expect(JSON.stringify(workflow)).toContain('finalize');
    expect(JSON.stringify(status)).toContain('rulesVersion');
    const listed = JSON.stringify(resources);
    expect(listed).toContain('acc://rules/line-endings');
    expect(listed).toContain('acc://skills/daily-report');
    expect(listed).toContain('acc://constitution');
  });
});
