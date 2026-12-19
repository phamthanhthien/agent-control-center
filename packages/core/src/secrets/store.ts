import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { validSecretName } from './refs.js';

/*
 * The secret store of docs/design/tool-gateway.md §9.2.
 *
 * ACC ships no native module, so each backend runs the system's own command. The value goes to the command on stdin and
 * never in argv, where `ps` and the shell history could show it. Errors never carry a value.
 *
 * Backends: macOS Keychain (`security -i`), Linux Secret Service (`secret-tool`), Windows DPAPI (PowerShell, cipher text
 * kept in `<ACC_HOME>/secrets/<name>.dpapi`) and a file with mode 600 when none of those exists.
 * `ACC_SECRET_BACKEND=file` (or `keychain`, `secret-service`, `dpapi`) picks one by hand.
 */

export type SecretBackendId = 'keychain' | 'secret-service' | 'dpapi' | 'file';
export const SECRET_BACKENDS: readonly SecretBackendId[] = ['keychain', 'secret-service', 'dpapi', 'file'];

export interface SecretStore {
  id: SecretBackendId;
  get(name: string): Promise<string | null>;
  /** Same as `get`, for the code that renders config files and cannot wait. */
  getSync(name: string): string | null;
  set(name: string, value: string): Promise<void>;
  remove(name: string): Promise<void>;
  /** Names only. */
  list(): Promise<string[]>;
}

export type SecretErrorCode = 'invalid-name' | 'invalid-value' | 'backend';

export class SecretError extends Error {
  constructor(
    readonly code: SecretErrorCode,
    message: string
  ) {
    super(message);
    this.name = 'SecretError';
  }
}

export interface RunResult {
  status: number | null;
  stdout: string;
  stderr: string;
  /** The program does not exist on this machine. */
  missing: boolean;
}

/** Runs a program and waits for it. The default is `spawnSync` without a shell. Tests pass a fake. */
export type CommandRunner = (command: string, args: string[], input?: string) => RunResult;

export const spawnRunner: CommandRunner = (command, args, input) => {
  const result = spawnSync(command, args, { input, encoding: 'utf8', windowsHide: true, timeout: 30_000, maxBuffer: 1 << 20 });
  const code = (result.error as NodeJS.ErrnoException | undefined)?.code;
  return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '', missing: code === 'ENOENT' };
};

/** Room for an OAuth sign-in (client, access and refresh tokens as one JSON line). */
export const SECRET_VALUE_MAX = 16_384;

export function checkSecretName(name: string): void {
  if (!validSecretName(name))
    throw new SecretError('invalid-name', `"${name}" is not a valid secret name. Use lowercase letters, digits and dashes (at most 64 characters).`);
}

export function checkSecretValue(value: string): void {
  if (value.length === 0) throw new SecretError('invalid-value', 'A secret value cannot be empty.');
  if (value.length > SECRET_VALUE_MAX) throw new SecretError('invalid-value', `A secret value is at most ${SECRET_VALUE_MAX} characters.`);
  if (/[\r\n\0]/.test(value)) throw new SecretError('invalid-value', 'A secret value must be a single line.');
}

/** The synchronous core of a backend. The async `SecretStore` wraps it. */
interface Backend {
  id: SecretBackendId;
  get(name: string): string | null;
  set(name: string, value: string): void;
  remove(name: string): void;
  list(): string[];
}

/** A failure message with the value cut out, in case the program echoed it. */
function failure(what: string, result: RunResult, value?: string): SecretError {
  let detail = (result.stderr || result.stdout).trim().split(/\r?\n/)[0] ?? '';
  if (value) detail = detail.split(value).join('[secret]');
  return new SecretError('backend', `${what} failed${result.status === null ? '' : ` (exit ${result.status})`}${detail ? `: ${detail}` : ''}`);
}

/* ------------------------------------------------------------------------------------------------------- Keychain */

const SERVICE = 'acc';

/** One word of a `security -i` line: in double quotes, `\` and `"` escaped. */
const securityWord = (text: string): string => `"${text.replace(/[\\"]/g, '\\$&')}"`;

function keychain(run: CommandRunner): Backend {
  return {
    id: 'keychain',
    get(name) {
      const result = run('security', ['find-generic-password', '-s', SERVICE, '-a', name, '-w']);
      if (result.status === 44) return null;
      if (result.status !== 0) throw failure('Reading from the Keychain', result);
      return result.stdout.replace(/\r?\n$/, '');
    },
    set(name, value) {
      // `security -i` reads its commands from stdin, so the value is not in argv.
      const result = run('security', ['-i'], `add-generic-password -U -s ${securityWord(SERVICE)} -a ${securityWord(name)} -w ${securityWord(value)}\n`);
      // In interactive mode a failed command can still exit 0: its message is on stderr.
      if (result.status !== 0 || /\bsecurity:|error/i.test(result.stderr)) throw failure('Writing to the Keychain', result, value);
    },
    remove(name) {
      const result = run('security', ['delete-generic-password', '-s', SERVICE, '-a', name]);
      if (result.status !== 0 && result.status !== 44) throw failure('Removing from the Keychain', result);
    },
    list() {
      const result = run('security', ['dump-keychain']);
      if (result.status !== 0) throw failure('Listing the Keychain', result);
      const names: string[] = [];
      for (const block of result.stdout.split(/^keychain:/m)) {
        if (!/"svce"<blob>="acc"/.test(block)) continue;
        const account = /"acct"<blob>="([^"]+)"/.exec(block)?.[1];
        if (account && validSecretName(account)) names.push(account);
      }
      return [...new Set(names)].sort();
    },
  };
}

/* ------------------------------------------------------------------------------------------------- Secret Service */

function secretService(run: CommandRunner): Backend {
  return {
    id: 'secret-service',
    get(name) {
      const result = run('secret-tool', ['lookup', 'service', SERVICE, 'name', name]);
      if (result.status === 0 && result.stdout.length > 0) return result.stdout.replace(/\r?\n$/, '');
      // `lookup` exits 1 with no output when nothing is stored.
      if (result.status === 0 || (result.status === 1 && !result.stderr.trim())) return null;
      throw failure('Reading from the Secret Service', result);
    },
    set(name, value) {
      const result = run('secret-tool', ['store', '--label=acc', 'service', SERVICE, 'name', name], value);
      if (result.status !== 0) throw failure('Writing to the Secret Service', result, value);
    },
    remove(name) {
      const result = run('secret-tool', ['clear', 'service', SERVICE, 'name', name]);
      if (result.status !== 0 && result.status !== 1) throw failure('Removing from the Secret Service', result);
    },
    list() {
      const result = run('secret-tool', ['search', '--all', 'service', SERVICE]);
      if (result.status !== 0 && result.status !== 1) throw failure('Listing the Secret Service', result);
      // Only the attribute lines are read; the output also holds the values, which are not kept.
      const names = [...`${result.stdout}\n${result.stderr}`.matchAll(/^attribute\.name = (\S+)\s*$/gm)].map((match) => match[1] ?? '');
      return [...new Set(names.filter(validSecretName))].sort();
    },
  };
}

/* ----------------------------------------------------------------------------------------------------------- DPAPI */

const POWERSHELL = 'powershell.exe';
const PS_BASE = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command'];
// The value travels as base64 on stdin: the console code page would damage non-ASCII text, and argv is not an option.
const PS_PROTECT =
  "$ErrorActionPreference='Stop';$t=[Console]::In.ReadToEnd().Trim();$v=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($t));ConvertTo-SecureString -String $v -AsPlainText -Force | ConvertFrom-SecureString";
const PS_UNPROTECT =
  "$ErrorActionPreference='Stop';$c=[Console]::In.ReadToEnd().Trim();$s=ConvertTo-SecureString -String $c;$b=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($s);try{$p=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($b);[Console]::Out.Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($p)))}finally{[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b)}";

export const secretsDir = (home: string): string => path.join(home, 'secrets');

function writePrivate(file: string, content: string): void {
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    writeFileSync(temp, content, { mode: 0o600 });
    renameSync(temp, file);
  } finally {
    rmSync(temp, { force: true });
  }
  try {
    chmodSync(file, 0o600);
  } catch {
    // No POSIX modes on this file system (Windows).
  }
}

function dpapi(run: CommandRunner, home: string): Backend {
  const fileOf = (name: string): string => path.join(secretsDir(home), `${name}.dpapi`);
  return {
    id: 'dpapi',
    get(name) {
      const file = fileOf(name);
      if (!existsSync(file)) return null;
      const result = run(POWERSHELL, [...PS_BASE, PS_UNPROTECT], readFileSync(file, 'utf8'));
      if (result.status !== 0) throw failure('Decrypting with DPAPI', result);
      return Buffer.from(result.stdout.trim(), 'base64').toString('utf8');
    },
    set(name, value) {
      const result = run(POWERSHELL, [...PS_BASE, PS_PROTECT], Buffer.from(value, 'utf8').toString('base64'));
      const cipher = result.stdout.trim();
      if (result.status !== 0 || !cipher) throw failure('Encrypting with DPAPI', result, value);
      writePrivate(fileOf(name), `${cipher}\n`);
    },
    remove(name) {
      rmSync(fileOf(name), { force: true });
    },
    list() {
      return listFiles(secretsDir(home), (file) => (file.endsWith('.dpapi') ? file.slice(0, -'.dpapi'.length) : null));
    },
  };
}

function listFiles(dir: string, nameOf: (file: string) => string | null): string[] {
  try {
    return readdirSync(dir)
      .map(nameOf)
      .filter((name): name is string => name !== null && validSecretName(name))
      .sort();
  } catch {
    return [];
  }
}

/* ------------------------------------------------------------------------------------------------------------ file */

function fileBackend(home: string): Backend {
  const fileOf = (name: string): string => path.join(secretsDir(home), name);
  return {
    id: 'file',
    get(name) {
      try {
        return readFileSync(fileOf(name), 'utf8');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw new SecretError('backend', `Reading ${name} failed: ${(error as NodeJS.ErrnoException).code ?? 'error'}`);
      }
    },
    set(name, value) {
      writePrivate(fileOf(name), value);
    },
    remove(name) {
      rmSync(fileOf(name), { force: true });
    },
    list() {
      return listFiles(secretsDir(home), (file) => (file.includes('.') ? null : file));
    },
  };
}

/* ----------------------------------------------------------------------------------------------------------- store */

export interface SecretStoreOptions {
  /** `ACC_HOME`. Default: the environment's, else `~/.acc`. */
  home?: string;
  platform?: NodeJS.Platform;
  run?: CommandRunner;
  /** Force a backend. Default: `ACC_SECRET_BACKEND`, else the one of this system. */
  backend?: SecretBackendId;
  env?: NodeJS.ProcessEnv;
}

function backendFor(options: SecretStoreOptions): Backend {
  const env = options.env ?? process.env;
  const home = options.home ?? env.ACC_HOME ?? path.join(homedir(), '.acc');
  const run = options.run ?? spawnRunner;
  const forced = options.backend ?? env.ACC_SECRET_BACKEND?.trim();
  const present = (command: string, probe: string[]): boolean => !run(command, probe).missing;
  let id: SecretBackendId;
  if (forced) {
    if (!(SECRET_BACKENDS as readonly string[]).includes(forced))
      throw new SecretError('backend', `Unknown secret backend "${forced}". Use ${SECRET_BACKENDS.join(', ')}.`);
    id = forced as SecretBackendId;
  } else {
    const platform = options.platform ?? process.platform;
    if (platform === 'darwin' && present('security', ['help'])) id = 'keychain';
    else if (platform === 'linux' && present('secret-tool', ['--version'])) id = 'secret-service';
    else if (platform === 'win32' && present(POWERSHELL, [...PS_BASE, '$PSVersionTable.PSVersion.Major'])) id = 'dpapi';
    else id = 'file';
  }
  return id === 'keychain' ? keychain(run) : id === 'secret-service' ? secretService(run) : id === 'dpapi' ? dpapi(run, home) : fileBackend(home);
}

export function secretStore(options: SecretStoreOptions = {}): SecretStore {
  const backend = backendFor(options);
  const getSync = (name: string): string | null => {
    checkSecretName(name);
    return backend.get(name);
  };
  return {
    id: backend.id,
    getSync,
    get: (name) => Promise.resolve().then(() => getSync(name)),
    async set(name, value) {
      checkSecretName(name);
      checkSecretValue(value);
      backend.set(name, value);
    },
    async remove(name) {
      checkSecretName(name);
      backend.remove(name);
    },
    async list() {
      return backend.list();
    },
  };
}

export interface SecretCheck {
  ok: boolean;
  backend: SecretBackendId;
  /** Why it failed, without a value. */
  error?: string;
}

/** Writes, reads and removes a throw-away secret: what `acc doctor` runs to say the backend works. */
export async function checkSecretBackend(store: SecretStore): Promise<SecretCheck> {
  const name = `acc-doctor-${randomBytes(4).toString('hex')}`;
  const value = `probe-${randomBytes(8).toString('hex')}`;
  try {
    await store.set(name, value);
    const back = await store.get(name);
    if (back !== value) return { ok: false, backend: store.id, error: 'A value written to the store was not read back.' };
    return { ok: true, backend: store.id };
  } catch (error) {
    return { ok: false, backend: store.id, error: error instanceof Error ? error.message : String(error) };
  } finally {
    await store.remove(name).catch(() => undefined);
  }
}
