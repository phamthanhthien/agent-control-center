import { mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ACC_REGISTRY_ENV } from '@acc/core';
import { accBinPath, initAcc, initRoot } from './engine.js';
import { takeRegistryFlag } from '../index.js';

const made: string[] = [];
let savedHome: string | undefined;
let savedRoot: string | undefined;
let savedRegistry: string | undefined;

function temp(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'acc-packaged-'));
  made.push(dir);
  return dir;
}

function makeRoot(dir: string): string {
  mkdirSync(path.join(dir, 'registry'), { recursive: true });
  writeFileSync(path.join(dir, 'acc.config.yaml'), 'schemaVersion: 1\n');
  return dir;
}

/** A fake npm install: `<pkg>/bin/acc.js`, `<pkg>/dist/index.js` and `<pkg>/pack/{acc.config.yaml,registry}`. */
function fakePackage(): { pkg: string; from: string; pack: string } {
  const pkg = temp();
  mkdirSync(path.join(pkg, 'bin'));
  mkdirSync(path.join(pkg, 'dist'));
  writeFileSync(path.join(pkg, 'bin', 'acc.js'), '');
  const pack = makeRoot(path.join(pkg, 'pack'));
  return { pkg, from: pathToFileURL(path.join(pkg, 'dist', 'index.js')).href, pack };
}

beforeEach(() => {
  savedHome = process.env.ACC_HOME;
  savedRoot = process.env.ACC_ROOT;
  savedRegistry = process.env.ACC_REGISTRY;
  delete process.env.ACC_ROOT;
  delete process.env.ACC_REGISTRY;
  process.env.ACC_HOME = temp();
});

afterEach(() => {
  for (const [name, value] of [
    ['ACC_HOME', savedHome],
    ['ACC_ROOT', savedRoot],
    ['ACC_REGISTRY', savedRegistry],
  ] as const) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

function recordedAccPath(): string {
  const raw = readFileSync(path.join(process.env.ACC_HOME as string, 'machine.yaml'), 'utf8');
  return (
    /^accPath:\s*(.+)$/m
      .exec(raw)?.[1]
      ?.trim()
      .replace(/^['"]|['"]$/g, '') ?? ''
  );
}

describe('accBinPath', () => {
  it('points at packages/cli/bin/acc.js in the monorepo', () => {
    expect(accBinPath().endsWith(path.join('packages', 'cli', 'bin', 'acc.js'))).toBe(true);
  });

  it('points at bin/acc.js of the published package when running from its dist/', () => {
    const { pkg, from } = fakePackage();
    expect(accBinPath(from)).toBe(path.join(pkg, 'bin', 'acc.js'));
  });
});

describe('acc init accPath', () => {
  it('creates ACC_HOME as mode 0700', () => {
    if (process.platform === 'win32') return;
    const parent = temp();
    const home = path.join(parent, 'new-acc-home');
    process.env.ACC_HOME = home;
    const { from } = fakePackage();
    initAcc(temp(), { packagedFrom: from });
    expect(statSync(home).mode & 0o777).toBe(0o700);
  });

  it('records the clone when init runs inside one', () => {
    const clone = makeRoot(temp());
    const sub = path.join(clone, 'packages', 'x');
    mkdirSync(sub, { recursive: true });
    const { from } = fakePackage();
    const info = initAcc(sub, { packagedFrom: from });
    expect(info.accPath).toBe(clone);
    expect(recordedAccPath()).toBe(clone);
  });

  it('records pack/ when the binary is the published package and no clone is found', () => {
    const { from, pack } = fakePackage();
    const elsewhere = temp();
    expect(initRoot(elsewhere, { packagedFrom: from })).toBe(pack);
    expect(initAcc(elsewhere, { packagedFrom: from }).accPath).toBe(pack);
    expect(recordedAccPath()).toBe(pack);
  });

  it('prefers pack/ over a stale accPath from an earlier init', () => {
    const stale = makeRoot(temp());
    const { from, pack } = fakePackage();
    writeFileSync(path.join(process.env.ACC_HOME as string, 'machine.yaml'), `machineId: abc\naccPath: ${stale}\n`);
    expect(initRoot(temp(), { packagedFrom: from })).toBe(pack);
  });

  it('records the folder named by ACC_REGISTRY or ACC_ROOT', () => {
    const registry = makeRoot(temp());
    const root = makeRoot(temp());
    const { from } = fakePackage();
    expect(initRoot(temp(), { env: { ACC_REGISTRY: registry }, packagedFrom: from })).toBe(registry);
    expect(initRoot(temp(), { env: { ACC_ROOT: root }, packagedFrom: from })).toBe(root);
  });
});

describe('--registry', () => {
  it('is removed from the arguments and stored in ACC_REGISTRY', () => {
    const dir = makeRoot(temp());
    const env: NodeJS.ProcessEnv = {};
    expect(takeRegistryFlag(['sync', '--registry', dir, '--quiet'], env)).toEqual(['sync', '--quiet']);
    expect(env[ACC_REGISTRY_ENV]).toBe(dir);
    const second: NodeJS.ProcessEnv = {};
    expect(takeRegistryFlag([`--registry=${dir}`, 'lint'], second)).toEqual(['lint']);
    expect(second[ACC_REGISTRY_ENV]).toBe(dir);
  });

  it('needs a value', () => {
    expect(() => takeRegistryFlag(['lint', '--registry'], {})).toThrow(/--registry needs/);
    expect(() => takeRegistryFlag(['--registry', '--quiet'], {})).toThrow(/--registry needs/);
  });

  it('leaves the arguments alone when the flag is absent', () => {
    const env: NodeJS.ProcessEnv = {};
    expect(takeRegistryFlag(['sync', '.', '--dry-run'], env)).toEqual(['sync', '.', '--dry-run']);
    expect(env[ACC_REGISTRY_ENV]).toBeUndefined();
  });
});
