import { describe, expect, it, vi } from 'vitest';
import type { McpServer } from '../config/load.js';
import { resolveNativeSecrets, withoutGatewayServers } from './servers.js';
import type { SecretStore } from './store.js';

const store = (values: Record<string, string>): SecretStore => ({
  id: 'file',
  getSync: (name) => values[name] ?? null,
  get: async (name) => values[name] ?? null,
  set: async () => undefined,
  remove: async () => undefined,
  list: async () => Object.keys(values),
});

describe('native server secrets', () => {
  const servers: McpServer[] = [
    { id: 'plain', command: 'x', env: { LOG: 'debug' } },
    { id: 'gh', command: 'npx', env: { TOKEN: '${secret:gh-token}' } },
    { id: 'hosted', url: 'https://example.test/mcp', headers: { Authorization: 'Bearer ${secret:gone}' } },
    { id: 'behind', command: 'npx', gateway: true, env: { TOKEN: '${secret:gh-token}' } },
  ];

  it('swaps references for values, keeps missing ones and drops gateway servers', () => {
    const result = resolveNativeSecrets(servers, () => store({ 'gh-token': 'ghp_value' }));
    expect(result.servers.map((s) => s.id)).toEqual(['plain', 'gh', 'hosted']);
    expect(result.servers[1]?.env).toEqual({ TOKEN: 'ghp_value' });
    expect(result.servers[2]?.headers).toEqual({ Authorization: 'Bearer ${secret:gone}' });
    expect(result.missing).toEqual(['gone']);
    expect(servers[1]?.env).toEqual({ TOKEN: '${secret:gh-token}' });
  });

  it('does not open the store when nothing refers to a secret, and survives a broken store', () => {
    const open = vi.fn(() => store({}));
    resolveNativeSecrets([servers[0] as McpServer], open);
    expect(open).not.toHaveBeenCalled();
    const result = resolveNativeSecrets([servers[1] as McpServer], () => {
      throw new Error('no backend');
    });
    expect(result.missing).toEqual(['gh-token']);
    expect(result.servers[0]?.env).toEqual({ TOKEN: '${secret:gh-token}' });
  });

  it('withoutGatewayServers keeps references untouched', () => {
    expect(withoutGatewayServers(servers).map((s) => s.id)).toEqual(['plain', 'gh', 'hosted']);
  });
});
