import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { secretStore, type SecretStore } from '@acc/core';
import { readSecretInput, secretCommand } from './secret.js';

let home = '';
let store: SecretStore;
beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'acc-secret-cmd-'));
  store = secretStore({ home, backend: 'file' });
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true });
});

const run = (args: string[], value = 'ghp_0123456789abcdef'): Promise<string> => secretCommand(args, { store, readValue: async () => value });

describe('acc secret', () => {
  it('sets, lists and removes by name and never prints a value', async () => {
    expect(await run(['list'])).toBe('No secrets stored (backend: file).\n');
    const set = await run(['set', 'github-token']);
    expect(set).toContain('Stored github-token (backend: file)');
    expect(set).toContain('${secret:github-token}');
    expect(set).not.toContain('ghp_');
    await run(['set', 'other'], 'x');
    expect(await run(['list'])).toBe('github-token\nother\n');
    expect(await store.get('github-token')).toBe('ghp_0123456789abcdef');
    expect(await run(['rm', 'github-token'])).toBe('Removed github-token (backend: file).\n');
    expect(await run(['rm', 'github-token'])).toBe('No secret called github-token.\n');
    expect(await run(['list'])).toBe('other\n');
  });

  it('refuses a value on the command line, a bad name and unknown actions', async () => {
    await expect(run(['set', 'github-token', 'ghp_value'])).rejects.toThrow('Pass the value on stdin');
    expect(await store.list()).toEqual([]);
    await expect(run(['set', 'Bad Name'])).rejects.toThrow('not a valid secret name');
    await expect(run(['set'])).rejects.toThrow('Usage: acc secret');
    await expect(run(['get', 'x'])).rejects.toThrow('Usage: acc secret');
    await expect(run(['list', 'x'])).rejects.toThrow('Usage: acc secret');
    await expect(run(['rm', 'a', 'b'])).rejects.toThrow('Usage: acc secret');
    await expect(run(['set', 'ok'], '')).rejects.toThrow('cannot be empty');
  });

  it('reads a piped value up to the last line break', async () => {
    const piped = Object.assign(Readable.from([Buffer.from('abc'), Buffer.from('def\r\n')]), { isTTY: false }) as unknown as NodeJS.ReadStream;
    expect(await readSecretInput('Value: ', piped)).toBe('abcdef');
    const bare = Object.assign(Readable.from([Buffer.from('no-newline')]), { isTTY: false }) as unknown as NodeJS.ReadStream;
    expect(await readSecretInput('Value: ', bare)).toBe('no-newline');
  });
});
