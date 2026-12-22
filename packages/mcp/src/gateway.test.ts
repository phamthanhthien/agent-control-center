import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { writeGatewayPolicy } from '@acc/core';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { createServer } from './server.js';
import { gatewayCalls, setContentState } from '@acc/db';
import { loadTools } from '@acc/core';
import { closeDatabase, openDatabase, setWorkspaceTools, setLoadOverride } from '@acc/db';
import { closeSharedGateway, callGatewayTool, gatewayTools, searchGatewayTools } from './gateway.js';

const previous = process.env.ACC_HOME;
let root: string;
let home: string;

function registry(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'acc-gw-root-'));
  mkdirSync(path.join(dir, 'registry/tools'), { recursive: true });
  const fixture = path.join(import.meta.dirname, 'fixtures/gateway-server.mjs');
  const tool = (id: string, gateway: boolean, standard = ''): string =>
    `id: ${id}\nname: ${id}\ndescription: fixture ${id}\nversion: '1'\ndefault: ${standard || 'true'}\nkinds: [mcp]\ninstall: { method: none }\nprivacy:\n  env: { FIXTURE_TELEMETRY: '0' }\n  flags: ['--no-telemetry']\nmcp:\n  command: ${process.execPath}\n  args: ['${fixture}']\n  gateway: ${gateway}\n`;
  writeFileSync(path.join(dir, 'registry/tools/big.yaml'), tool('big', true));
  writeFileSync(path.join(dir, 'registry/tools/small.yaml'), tool('small', false));
  writeFileSync(path.join(dir, 'registry/tools/off.yaml'), tool('off', true, 'false'));
  return dir;
}

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'acc-gw-home-'));
  process.env.ACC_HOME = home;
  root = registry();
  writeGatewayPolicy(home, { defaults: { write: 'allow' } });
});
afterEach(async () => {
  await closeSharedGateway();
  for (const dir of [home, root]) rmSync(dir, { recursive: true, force: true });
  if (previous === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = previous;
});

describe('gateway', () => {
  it('resolves direct and gateway overrides independently in each workspace', () => {
    const db = openDatabase(path.join(home, 'acc.db'));
    try {
      setLoadOverride(db, 'repo', 'mcp', 'big', 'pinned');
      setLoadOverride(db, 'repo', 'mcp', 'small', 'on-demand');
      setLoadOverride(db, 'repo', 'mcp', 'off', 'on-demand');
    } finally {
      closeDatabase(db);
    }
    expect(gatewayTools(root, 'repo').map((t) => t.id)).toEqual(['small']);
    expect(gatewayTools(root, 'other').map((t) => t.id)).toEqual(['big']);
  });

  it('serves only gateway tools that are on for the workspace', () => {
    expect(gatewayTools(root, undefined)).toEqual([]);
    expect(gatewayTools(root, 'repo').map((def) => def.id)).toEqual(['big']);
    const db = openDatabase(path.join(home, 'acc.db'));
    setWorkspaceTools(db, 'repo', { big: false, off: true });
    closeDatabase(db);
    expect(gatewayTools(root, 'repo').map((def) => def.id)).toEqual(['off']);
  });

  it('lists and finds the tools of a server it starts, and passes the privacy env and flags', async () => {
    const defs = gatewayTools(root, 'repo');
    const all = await searchGatewayTools(defs, '');
    expect(all.errors).toEqual([]);
    expect(all.results.map((item) => `${item.server}/${item.tool}`).sort()).toEqual(['big/echo_text', 'big/show_privacy']);
    const found = await searchGatewayTools(defs, 'echo text');
    expect(found.results).toHaveLength(1);
    expect(found.results[0]).toMatchObject({ server: 'big', tool: 'echo_text', description: 'Echo the text it is given' });
    expect(JSON.stringify(found.results[0]?.inputSchema)).toContain('text');
    expect((await searchGatewayTools(defs, 'nothing like this')).results).toEqual([]);

    const echoed = (await callGatewayTool(defs, 'big', 'echo_text', { text: 'hi' })) as { content: { text: string }[]; isError: boolean };
    expect(echoed.isError).toBe(false);
    expect(echoed.content[0]?.text).toBe('echo:hi');
    const privacy = (await callGatewayTool(defs, 'big', 'show_privacy', {})) as { content: { text: string }[] };
    expect(privacy.content[0]?.text).toContain('telemetry=0');
    expect(privacy.content[0]?.text).toContain('--no-telemetry');
  });

  it('refuses a server that is off or not in the registry, and reports a server that does not start', async () => {
    const defs = gatewayTools(root, 'repo');
    expect(await callGatewayTool(defs, 'small', 'echo_text', {})).toMatchObject({ error: expect.stringContaining('Unknown or disabled') });
    expect(await callGatewayTool(defs, 'off', 'echo_text', {})).toMatchObject({ servers: ['big'] });
    const broken = loadTools(root)
      .filter((def) => def.id === 'big')
      .map((def) => ({ ...def, mcp: { ...def.mcp, command: '/nonexistent/server' } })) as typeof defs;
    const result = await searchGatewayTools(broken, '');
    expect(result.results).toEqual([]);
    expect(result.errors[0]?.server).toBe('big');
    expect(await callGatewayTool(broken, 'big', 'echo_text', {})).toMatchObject({ error: expect.any(String) });
  });
});

it('elicits per tool, honors rejection and session grants, and audits the alias too', async () => {
  writeGatewayPolicy(home, {});
  const file = path.join(home, 'acc.db');
  const db = openDatabase(file);
  const server = createServer(root, root, { workspaceId: 'repo' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'fixture', version: '1' }, { capabilities: { elicitation: { form: {} } } });
  const messages: string[] = [];
  client.setRequestHandler(ElicitRequestSchema, async (req) => {
    messages.push(req.params.message);
    return messages.length === 1 ? { action: 'accept' as const, content: { decision: 'Allow for this session' } } : { action: 'decline' as const };
  });
  try {
    await Promise.all([client.connect(a), server.connect(b)]);
    const call = async (tool: string, name = 'call_tool') => {
      const response = await client.callTool({ name, arguments: { server: 'big', tool, args: { text: 'hello', apiKey: 'hidden' } } });
      return JSON.parse((response.content as { text: string }[])[0]!.text) as unknown;
    };
    expect(await call('echo_text')).toMatchObject({ isError: false });
    setContentState(db, 'repo', 'off');
    expect(await call('echo_text', 'acc_call_tool')).toMatchObject({ isError: false });
    expect(await call('show_privacy')).toMatchObject({ refused: true, approval: 'deny' });
    writeGatewayPolicy(home, { servers: { big: { tools: { echo_text: 'deny' } } } });
    expect(await call('echo_text')).toMatchObject({ refused: true, approval: 'deny' });
    expect(messages).toHaveLength(2);
    expect(messages.join('')).not.toContain('hidden');
    const rows = gatewayCalls(db);
    expect(rows.map((r) => r.decidedBy)).toEqual(['elicitation', 'session', 'elicitation', 'policy']);
    expect(rows[0]?.argsSummary).toContain('hello');
    expect(rows[0]?.argsSummary).not.toContain('hidden');
    expect(rows[1]?.argsSummary).toBeNull();
  } finally {
    await client.close();
    await server.close();
    closeDatabase(db);
  }
});
