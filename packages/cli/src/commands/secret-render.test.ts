import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { secretStore, type McpServer } from '@acc/core';
import { initAcc, mcpServersForDelivery, resolveMcpServers, syncRepo } from './engine.js';

let root = '';
let before: string | undefined;

beforeEach(() => {
  before = process.env.ACC_HOME;
  root = mkdtempSync(path.join(tmpdir(), 'acc-render-'));
  process.env.ACC_HOME = path.join(root, 'acc-home');
  mkdirSync(process.env.ACC_HOME, { recursive: true });
});
afterEach(() => {
  if (before === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = before;
  rmSync(root, { recursive: true, force: true });
});

const servers: McpServer[] = [
  { id: 'native', command: 'npx', env: { TOKEN: '${secret:native-token}', LOG: 'x' } },
  { id: 'behind', command: 'npx', gateway: true, env: { TOKEN: '${secret:native-token}' } },
  { id: 'unset', command: 'npx', env: { TOKEN: '${secret:unset-token}' } },
];

describe('rendering servers that refer to secrets', () => {
  it('local delivery writes the value for a server the agent starts, and nothing for a gateway server', async () => {
    await secretStore({ home: process.env.ACC_HOME }).set('native-token', 'native-value-123');
    const local = mcpServersForDelivery(servers, 'local');
    expect(local.map((server) => server.id)).toEqual(['native', 'unset']);
    expect(local[0]?.env).toEqual({ TOKEN: 'native-value-123', LOG: 'x' });
    expect(local[1]?.env).toEqual({ TOKEN: '${secret:unset-token}' });
    expect(resolveMcpServers(servers).map((server) => server.id)).toEqual(['native', 'unset']);
  });

  it('a committed file never gets a value: references stay and gateway servers are left out', async () => {
    await secretStore({ home: process.env.ACC_HOME }).set('native-token', 'native-value-123');
    const committed = mcpServersForDelivery(servers, 'commit');
    expect(committed.map((server) => server.id)).toEqual(['native', 'unset']);
    expect(JSON.stringify(committed)).not.toContain('native-value-123');
    expect(committed[0]?.env).toEqual({ TOKEN: '${secret:native-token}', LOG: 'x' });
  });

  it('sync writes the value of an installed native server to the agent file of a local workspace only', async () => {
    const repo = path.join(root, 'repo');
    mkdirSync(repo, { recursive: true });
    execFileSync('git', ['init'], { cwd: repo });
    initAcc(process.cwd(), { targets: ['cursor'] });
    await secretStore({ home: process.env.ACC_HOME }).set('native-token', 'native-value-123');
    mkdirSync(path.join(process.env.ACC_HOME ?? '', 'library', 'mcp'), { recursive: true });
    writeFileSync(
      path.join(process.env.ACC_HOME ?? '', 'library', 'mcp', 'servers.yaml'),
      'servers:\n  native:\n    command: npx\n    env: { TOKEN: "${secret:native-token}" }\n  behind:\n    command: npx\n    gateway: true\n    env: { TOKEN: "${secret:native-token}" }\n'
    );
    await syncRepo(repo, { accRoot: process.cwd() });
    const file = JSON.parse(readFileSync(path.join(repo, '.cursor', 'mcp.json'), 'utf8')) as { mcpServers: Record<string, { env?: Record<string, string> }> };
    expect(file.mcpServers.native?.env).toEqual({ TOKEN: 'native-value-123' });
    expect(file.mcpServers.behind).toBeUndefined();
  }, 30_000);
});
