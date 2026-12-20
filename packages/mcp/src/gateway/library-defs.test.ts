import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { gatewayServerDefs, libraryServerDef } from './tools.js';

const root = path.resolve(import.meta.dirname, '../../../..');
const file = (): string => path.join(process.env.ACC_HOME ?? '', 'library', 'mcp', 'servers.yaml');

afterEach(() => {
  rmSync(path.join(process.env.ACC_HOME ?? '', 'library'), { recursive: true, force: true });
});

describe('library servers behind the gateway', () => {
  it('keeps secret references in the definition: only the pool swaps them for values', () => {
    expect(libraryServerDef({ id: 'github', command: 'npx', args: ['-y', 'server'], env: { GITHUB_TOKEN: '${secret:github-token}' }, gateway: true })).toEqual({
      id: 'github',
      source: 'library',
      url: undefined,
      command: 'npx',
      args: ['-y', 'server'],
      env: { GITHUB_TOKEN: '${secret:github-token}' },
      headers: undefined,
    });
    expect(libraryServerDef({ id: 'hosted', url: 'https://x.test/mcp', command: 'ignored', headers: { Authorization: 'Bearer ${secret:tok}' } })).toMatchObject(
      {
        url: 'https://x.test/mcp',
        command: undefined,
        args: [],
        headers: { Authorization: 'Bearer ${secret:tok}' },
      }
    );
  });

  it('serves installed servers marked gateway: true for a workspace, and only those', async () => {
    mkdirSync(path.dirname(file()), { recursive: true });
    writeFileSync(
      file(),
      [
        'servers:',
        '  behind:',
        '    command: npx',
        '    args: [-y, thing]',
        '    gateway: true',
        '    env: { TOKEN: "${secret:behind-token}" }',
        '  native:',
        '    command: npx',
        '    args: [-y, other]',
        '',
      ].join('\n')
    );
    const defs = await gatewayServerDefs(root, 'some-workspace');
    expect(defs.filter((def) => def.source === 'library').map((def) => def.id)).toEqual(['behind']);
    expect(defs.find((def) => def.id === 'behind')?.env).toEqual({ TOKEN: '${secret:behind-token}' });
    expect(await gatewayServerDefs(root, undefined)).toEqual([]);
  });
});
