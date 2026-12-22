import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, describe, expect, it } from 'vitest';
import { annotationsOf, TOOL_ANNOTATIONS } from './annotations.js';
import { createServer } from './server.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const HINTS = ['readOnlyHint', 'destructiveHint', 'idempotentHint', 'openWorldHint'] as const;
let client: Client | undefined;

afterEach(async () => {
  await client?.close();
  client = undefined;
});

/** The `tools/list` answer of a server built in this process, with a temp ACC_HOME so nothing real is touched. */
async function listed() {
  process.env.ACC_HOME ??= mkdtempSync(path.join(tmpdir(), 'acc-mcp-annotations-'));
  const server = createServer(root, root, { global: true });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: 'acc-test', version: '0.0.0' });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  return (await client.listTools()).tools;
}

describe('MCP tool annotations', () => {
  it('gives every listed tool all four hints as booleans', async () => {
    const tools = await listed();
    expect(tools.length).toBeGreaterThan(0);
    for (const tool of tools) {
      expect(tool.annotations, `${tool.name} has no annotations`).toBeDefined();
      for (const hint of HINTS) expect(typeof tool.annotations?.[hint], `${tool.name}.${hint}`).toBe('boolean');
    }
  });

  it('lists exactly the tools that have an entry in TOOL_ANNOTATIONS', async () => {
    const names = (await listed()).map((tool) => tool.name).sort();
    expect(names).toEqual(Object.keys(TOOL_ANNOTATIONS).sort());
  });

  it('marks a tool read-only only when it is also idempotent and not destructive', async () => {
    for (const tool of await listed()) {
      if (tool.annotations?.readOnlyHint) {
        expect(tool.annotations.idempotentHint, `${tool.name} idempotent`).toBe(true);
        expect(tool.annotations.destructiveHint, `${tool.name} destructive`).toBe(false);
      }
    }
  });

  it('emits the expected hints for representative tools', async () => {
    const byName = new Map((await listed()).map((tool) => [tool.name, tool.annotations]));
    const local = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
    for (const name of [
      'get_rules',
      'search',
      'find_repo',
      'workflow_status',
      'read_run_output',
      'list_child_sessions',
      'list_team_roles',
      'find_skill',
      'find_rule',
      'find_agent',
      'get_agent',
    ])
      expect(byName.get(name), name).toEqual(local);
    expect(byName.get('memory_save')).toEqual({ readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false });
    expect(byName.get('memory_search')).toMatchObject({ readOnlyHint: false, destructiveHint: false });
    expect(byName.get('save_handoff')).toEqual({ readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false });
    expect(byName.get('memory_forget')).toEqual({ readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false });
    expect(byName.get('run_command')).toEqual({ readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false });
    const gatewayRead = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };
    const gatewayCall = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true };
    for (const name of ['find_mcp', 'acc_search_tool']) expect(byName.get(name), name).toEqual(gatewayRead);
    for (const name of ['call_tool', 'acc_call_tool']) expect(byName.get(name), name).toEqual(gatewayCall);
    expect(byName.get('start_session')).toEqual({ readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true });
    expect(byName.get('send_to_session')).toMatchObject({ readOnlyHint: false, openWorldHint: true });
  });

  it('throws for a tool name without an entry', () => {
    expect(() => annotationsOf('not_a_tool')).toThrow(/no annotations/);
    expect(annotationsOf('get_rules')).toEqual(TOOL_ANNOTATIONS.get_rules);
  });
});
