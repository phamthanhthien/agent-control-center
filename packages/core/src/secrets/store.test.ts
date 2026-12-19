import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { checkSecretBackend, secretStore, type CommandRunner, type RunResult } from './store.js';

const dirs: string[] = [];
const tempHome = (): string => {
  const dir = mkdtempSync(path.join(tmpdir(), 'acc-secrets-'));
  dirs.push(dir);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

interface Call {
  command: string;
  args: string[];
  input: string | undefined;
}
const ok = (stdout = '', status = 0, stderr = ''): RunResult => ({ status, stdout, stderr, missing: false });
function recorder(answer: (call: Call) => RunResult): { run: CommandRunner; calls: Call[] } {
  const calls: Call[] = [];
  return {
    calls,
    run: (command, args, input) => {
      const call = { command, args, input };
      calls.push(call);
      return answer(call);
    },
  };
}

const VALUE = 'v4lue-with "quotes" and \\ slash';

describe('secret store: file backend', () => {
  it('stores, reads, lists and removes with mode 600 and a validated name', async () => {
    const home = tempHome();
    const store = secretStore({ home, backend: 'file' });
    expect(store.id).toBe('file');
    await store.set('github-token', 'ghp_value');
    await store.set('other', 'x');
    expect(await store.get('github-token')).toBe('ghp_value');
    expect(store.getSync('github-token')).toBe('ghp_value');
    expect(await store.get('missing')).toBeNull();
    expect(await store.list()).toEqual(['github-token', 'other']);
    if (process.platform !== 'win32') {
      expect(statSync(path.join(home, 'secrets', 'github-token')).mode & 0o777).toBe(0o600);
      expect(statSync(path.join(home, 'secrets')).mode & 0o777).toBe(0o700);
    }
    await store.remove('github-token');
    expect(await store.get('github-token')).toBeNull();
    expect(await store.list()).toEqual(['other']);
    await store.remove('github-token');
  });

  it('rejects names that could leave the folder and values that are empty or span lines', async () => {
    const store = secretStore({ home: tempHome(), backend: 'file' });
    for (const bad of ['../x', 'A', 'a/b', '', 'a.b']) {
      await expect(store.set(bad, 'v')).rejects.toMatchObject({ code: 'invalid-name' });
      await expect(store.get(bad)).rejects.toMatchObject({ code: 'invalid-name' });
      expect(() => store.getSync(bad)).toThrow();
    }
    await expect(store.set('ok', '')).rejects.toMatchObject({ code: 'invalid-value' });
    await expect(store.set('ok', 'a\nb')).rejects.toMatchObject({ code: 'invalid-value' });
    await expect(store.set('ok', 'x'.repeat(20_000))).rejects.toMatchObject({ code: 'invalid-value' });
  });

  it('ignores stray files when listing', async () => {
    const home = tempHome();
    const store = secretStore({ home, backend: 'file' });
    await store.set('real', 'v');
    writeFileSync(path.join(home, 'secrets', 'Bad Name'), 'x');
    writeFileSync(path.join(home, 'secrets', 'real.tmp'), 'x');
    expect(await store.list()).toEqual(['real']);
  });

  it('reports a probe round trip, and a failing backend without a value', async () => {
    const store = secretStore({ home: tempHome(), backend: 'file' });
    expect(await checkSecretBackend(store)).toEqual({ ok: true, backend: 'file' });
    expect(await store.list()).toEqual([]);
    const { run } = recorder(() => ok('', 1, 'no bus'));
    const broken = secretStore({ home: tempHome(), backend: 'secret-service', run });
    const result = await checkSecretBackend(broken);
    expect(result.ok).toBe(false);
    expect(result.error).toContain('no bus');
  });
});

describe('secret store: backend choice', () => {
  const missing: CommandRunner = () => ({ status: null, stdout: '', stderr: '', missing: true });
  const present: CommandRunner = () => ok();

  it('picks the system store of each platform and falls back to the file', () => {
    const home = tempHome();
    expect(secretStore({ home, platform: 'darwin', run: present, env: {} }).id).toBe('keychain');
    expect(secretStore({ home, platform: 'linux', run: present, env: {} }).id).toBe('secret-service');
    expect(secretStore({ home, platform: 'win32', run: present, env: {} }).id).toBe('dpapi');
    for (const platform of ['darwin', 'linux', 'win32', 'freebsd'] as const) expect(secretStore({ home, platform, run: missing, env: {} }).id).toBe('file');
  });

  it('takes ACC_SECRET_BACKEND over the platform and refuses an unknown one', () => {
    const home = tempHome();
    expect(secretStore({ home, platform: 'darwin', run: present, env: { ACC_SECRET_BACKEND: 'file' } }).id).toBe('file');
    expect(() => secretStore({ home, env: { ACC_SECRET_BACKEND: 'vault' } })).toThrow(/Unknown secret backend/);
  });
});

describe('secret store: system backends never put the value in argv', () => {
  it('Keychain: add through `security -i` on stdin, read, remove, list', async () => {
    const { run, calls } = recorder(({ args }) => {
      if (args[0] === 'find-generic-password') return ok('stored-value\n');
      if (args[0] === 'dump-keychain')
        return ok(
          'keychain: "/x/login.keychain-db"\n    "acct"<blob>="github-token"\n    "svce"<blob>="acc"\nkeychain: "/x"\n    "acct"<blob>="not-ours"\n    "svce"<blob>="other"\n'
        );
      return ok();
    });
    const store = secretStore({ home: tempHome(), backend: 'keychain', run });
    await store.set('github-token', VALUE);
    expect(calls[0]?.command).toBe('security');
    expect(calls[0]?.args).toEqual(['-i']);
    expect(calls[0]?.input).toBe('add-generic-password -U -s "acc" -a "github-token" -w "v4lue-with \\"quotes\\" and \\\\ slash"\n');
    expect(await store.get('github-token')).toBe('stored-value');
    expect(await store.list()).toEqual(['github-token']);
    await store.remove('github-token');
    expect(calls.map((c) => c.args[0])).toEqual(['-i', 'find-generic-password', 'dump-keychain', 'delete-generic-password']);
    expect(JSON.stringify(calls.map((c) => c.args))).not.toContain('v4lue');
  });

  it('Keychain: exit 44 means not found; a failed add is an error without the value', async () => {
    const notFound = secretStore({ home: tempHome(), backend: 'keychain', run: () => ok('', 44) });
    expect(await notFound.get('x')).toBeNull();
    await notFound.remove('x');
    const failing = secretStore({ home: tempHome(), backend: 'keychain', run: () => ok('', 0, `security: SecKeychainItemCreate failed for ${VALUE}`) });
    const error = await failing.set('x', VALUE).catch((e: Error) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).not.toContain('v4lue');
  });

  it('Secret Service: value on stdin of `secret-tool store`, lookup, clear, search', async () => {
    const { run, calls } = recorder(({ args }) => {
      if (args[0] === 'lookup') return ok('the-value');
      if (args[0] === 'search')
        return ok('[/org/x/1]\nlabel = acc\nsecret = hidden\nattribute.service = acc\nattribute.name = github-token\n\n[/org/x/2]\nattribute.name = other\n');
      return ok();
    });
    const store = secretStore({ home: tempHome(), backend: 'secret-service', run });
    await store.set('github-token', VALUE);
    expect(calls[0]).toEqual({ command: 'secret-tool', args: ['store', '--label=acc', 'service', 'acc', 'name', 'github-token'], input: VALUE });
    expect(await store.get('github-token')).toBe('the-value');
    expect(await store.list()).toEqual(['github-token', 'other']);
    await store.remove('github-token');
    expect(calls.at(-1)?.args).toEqual(['clear', 'service', 'acc', 'name', 'github-token']);
    expect(JSON.stringify(calls.map((c) => c.args))).not.toContain('v4lue');
  });

  it('Secret Service: nothing stored is null, any other failure throws', async () => {
    expect(await secretStore({ home: tempHome(), backend: 'secret-service', run: () => ok('', 1) }).get('x')).toBeNull();
    await expect(secretStore({ home: tempHome(), backend: 'secret-service', run: () => ok('', 1, 'Cannot autolaunch D-Bus') }).get('x')).rejects.toThrow(
      /D-Bus/
    );
  });

  it('DPAPI: base64 of the value on stdin, cipher text in <home>/secrets/<name>.dpapi', async () => {
    const home = tempHome();
    const { run, calls } = recorder(({ args }) =>
      args.at(-1)?.includes('ConvertFrom-SecureString') ? ok('01000000d08c9ddf\r\n') : ok(Buffer.from('plain', 'utf8').toString('base64'))
    );
    const store = secretStore({ home, backend: 'dpapi', run });
    await store.set('github-token', VALUE);
    expect(calls[0]?.command).toBe('powershell.exe');
    expect(calls[0]?.input).toBe(Buffer.from(VALUE, 'utf8').toString('base64'));
    expect(JSON.stringify(calls[0]?.args)).not.toContain('v4lue');
    expect(readFileSync(path.join(home, 'secrets', 'github-token.dpapi'), 'utf8').trim()).toBe('01000000d08c9ddf');
    expect(await store.get('github-token')).toBe('plain');
    expect(calls[1]?.input?.trim()).toBe('01000000d08c9ddf');
    expect(await store.get('missing')).toBeNull();
    expect(await store.list()).toEqual(['github-token']);
    await store.remove('github-token');
    expect(await store.list()).toEqual([]);
  });

  it.runIf(process.platform === 'win32')(
    'DPAPI: round trip through the real PowerShell, with non-ASCII text',
    async () => {
      const home = tempHome();
      const store = secretStore({ home, backend: 'dpapi' });
      const value = `pässwörd-日本-${VALUE}`;
      await store.set('real-probe', value);
      const cipher = readFileSync(path.join(home, 'secrets', 'real-probe.dpapi'), 'utf8');
      expect(cipher).not.toContain('pässwörd');
      expect(await store.get('real-probe')).toBe(value);
      await store.remove('real-probe');
    },
    60_000
  );
});
