import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { secretStore, type SecretStore } from '@acc/core';
import { secretDiagnostics } from './secret-doctor.js';

let home = '';
let repo = '';
let store: SecretStore;
let before: string | undefined;

beforeEach(() => {
  before = process.env.ACC_HOME;
  home = mkdtempSync(path.join(tmpdir(), 'acc-secret-doctor-'));
  repo = mkdtempSync(path.join(tmpdir(), 'acc-secret-doctor-repo-'));
  process.env.ACC_HOME = home;
  store = secretStore({ home, backend: 'file' });
  mkdirSync(path.join(home, 'library', 'mcp'), { recursive: true });
});
afterEach(() => {
  if (before === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = before;
  rmSync(home, { recursive: true, force: true });
  rmSync(repo, { recursive: true, force: true });
});

const servers = (yaml: string): void => writeFileSync(path.join(home, 'library', 'mcp', 'servers.yaml'), `servers:\n${yaml}`);

describe('secret checks of acc doctor', () => {
  it('says nothing when no secret is stored or referenced', async () => {
    expect(await secretDiagnostics(repo, { store, home })).toEqual([]);
  });

  it('warns that the file backend keeps plain files, and names a reference with no value', async () => {
    servers('  github:\n    command: npx\n    env: { TOKEN: "${secret:github-token}" }\n');
    const lines = await secretDiagnostics(repo, { store, home });
    expect(lines).toEqual([
      `warn secrets: stored in plain files under ${path.join(home, 'secrets')} (mode 600), because no system store was found.`,
      'warn secrets: github refers to the secret github-token, which is not stored. Run: acc secret set github-token',
    ]);
    await store.set('github-token', 'ghp_0123456789abcdef');
    expect(await secretDiagnostics(repo, { store, home })).toHaveLength(1);
  });

  it('reports a backend that does not work, without a value', async () => {
    servers('  github:\n    command: npx\n    env: { TOKEN: "${secret:github-token}" }\n');
    const broken: SecretStore = { ...store, id: 'keychain', set: async () => Promise.reject(new Error('keychain locked')), list: async () => [] };
    const lines = await secretDiagnostics(repo, { store: broken, home });
    expect(lines[0]).toBe('warn secrets: the keychain backend does not work: keychain locked. Set ACC_SECRET_BACKEND=file to use a file with mode 600.');
  });

  it('warns when an agent MCP file holds the plain value of a server whose config only has a reference', async () => {
    servers(
      '  github:\n    command: npx\n    env: { TOKEN: "${secret:github-token}" }\n  clean:\n    command: npx\n    env: { TOKEN: "${secret:clean-token}" }\n'
    );
    await store.set('github-token', 'ghp_0123456789abcdef');
    await store.set('clean-token', 'clean-0123456789');
    mkdirSync(path.join(repo, '.cursor'), { recursive: true });
    writeFileSync(
      path.join(repo, '.cursor', 'mcp.json'),
      JSON.stringify({
        mcpServers: { github: { command: 'npx', env: { TOKEN: 'ghp_0123456789abcdef' } }, clean: { command: 'npx', env: { TOKEN: '${secret:clean-token}' } } },
      })
    );
    const lines = (await secretDiagnostics(repo, { store, home })).filter((line) => line.includes('plain text'));
    expect(lines).toEqual([
      'warn secrets: .cursor/mcp.json holds the value of TOKEN for github in plain text, because the agent starts that server. Set gateway: true on it to keep the value out of the file.',
    ]);
    expect(lines.join('\n')).not.toContain('ghp_');
  });
});
