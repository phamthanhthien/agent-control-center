import { materialize } from '@acc/core';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { adapterId, renderHermes, renderHermesMcp } from './index.js';

describe('hermes adapter', () => {
  it('writes no rule or skill files: Hermes reads AGENTS.md', () => {
    expect(adapterId).toBe('hermes');
    expect(renderHermes()).toEqual([]);
  });

  it('renders the ACC server as a user-level yaml-region entry of mcp_servers in config.yaml', () => {
    const files = renderHermesMcp([
      { id: 'agent-control-center', command: '/usr/local/bin/node', args: ['/opt/acc/bin/acc.js', 'mcp', 'serve'], env: { ACC_HOME: 'C:\\Users\\me\\.acc' } },
      { id: 'remote', url: 'https://example.com/mcp' },
    ] as never);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatchObject({ path: 'config.yaml', scope: 'user', targetId: 'hermes', format: 'yaml-region', mergeKey: 'mcp_servers' });
    const parsed = parse(materialize('', files[0]!)) as { mcp_servers: Record<string, unknown> };
    expect(parsed.mcp_servers['agent-control-center']).toEqual({
      command: '/usr/local/bin/node',
      args: ['/opt/acc/bin/acc.js', 'mcp', 'serve'],
      env: { ACC_HOME: 'C:\\Users\\me\\.acc' },
    });
    expect(parsed.mcp_servers.remote).toEqual({ url: 'https://example.com/mcp' });
  });
});
