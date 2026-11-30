import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { describeAccRoot, findAccRoot, packagedAccRoot, resolveAccRoot } from './root.js';

function temp(): string {
  return realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-root-')));
}

function makeRoot(dir: string): string {
  mkdirSync(path.join(dir, 'registry'), { recursive: true });
  writeFileSync(path.join(dir, 'acc.config.yaml'), 'schemaVersion: 1\n');
  return dir;
}

function machine(home: string, accPath: string): void {
  mkdirSync(home, { recursive: true });
  writeFileSync(path.join(home, 'machine.yaml'), `machineId: m1\naccPath: ${JSON.stringify(accPath)}\n`);
}

/** A fake install: `<pkg>/dist/index.js` next to `<pkg>/pack/{acc.config.yaml,registry}`. */
function fakePackage(): { from: string; pack: string } {
  const pkg = temp();
  const pack = makeRoot(path.join(pkg, 'pack'));
  mkdirSync(path.join(pkg, 'dist'));
  return { from: pathToFileURL(path.join(pkg, 'dist', 'index.js')).href, pack };
}

const NOWHERE = pathToFileURL(path.join(temp(), 'dist', 'x.js')).href;

describe('resolveAccRoot', () => {
  it('prefers ACC_ROOT over everything else', () => {
    const explicit = makeRoot(temp());
    const known = makeRoot(temp());
    const home = temp();
    machine(home, known);
    const env = { ACC_ROOT: explicit, ACC_HOME: home };
    expect(resolveAccRoot(makeRoot(temp()), { env, packagedFrom: fakePackage().from })).toBe(explicit);
  });

  it('treats ACC_REGISTRY like ACC_ROOT and lets it win', () => {
    const registry = makeRoot(temp());
    const root = makeRoot(temp());
    expect(resolveAccRoot(temp(), { env: { ACC_REGISTRY: registry }, packagedFrom: NOWHERE })).toBe(registry);
    expect(resolveAccRoot(temp(), { env: { ACC_REGISTRY: registry, ACC_ROOT: root }, packagedFrom: NOWHERE })).toBe(registry);
    expect(() => resolveAccRoot(temp(), { env: { ACC_REGISTRY: temp() }, packagedFrom: NOWHERE })).toThrow(/ACC_REGISTRY/);
  });

  it('throws when ACC_ROOT has no acc.config.yaml', () => {
    expect(() => resolveAccRoot(temp(), { env: { ACC_ROOT: temp() }, packagedFrom: NOWHERE })).toThrow(/ACC_ROOT/);
  });

  it('uses accPath from machine.yaml before the packaged copy and the walk up', () => {
    const known = makeRoot(temp());
    const home = temp();
    machine(home, known);
    const clone = makeRoot(temp());
    expect(resolveAccRoot(clone, { env: { ACC_HOME: home }, packagedFrom: fakePackage().from })).toBe(known);
  });

  it('skips accPath once that folder lost its acc.config.yaml', () => {
    const home = temp();
    machine(home, temp());
    const fake = fakePackage();
    expect(resolveAccRoot(temp(), { env: { ACC_HOME: home }, packagedFrom: fake.from })).toBe(fake.pack);
  });

  it('uses the packaged copy before walking up from the start folder', () => {
    const fake = fakePackage();
    const clone = makeRoot(temp());
    expect(resolveAccRoot(clone, { env: { ACC_HOME: temp() }, packagedFrom: fake.from })).toBe(fake.pack);
  });

  it('walks up from the start folder when there is no override, machine path or packaged copy', () => {
    const clone = makeRoot(temp());
    const nested = path.join(clone, 'a', 'b');
    mkdirSync(nested, { recursive: true });
    expect(resolveAccRoot(nested, { env: { ACC_HOME: temp() }, packagedFrom: NOWHERE })).toBe(clone);
  });

  it('throws when nothing is found', () => {
    expect(() => resolveAccRoot(temp(), { env: { ACC_HOME: temp() }, packagedFrom: NOWHERE })).toThrow(/acc.config.yaml not found/);
  });
});

describe('packagedAccRoot', () => {
  it('finds pack/ beside a bundled dist/ and ignores a pack/ without a registry', () => {
    const fake = fakePackage();
    expect(packagedAccRoot(fake.from)).toBe(fake.pack);
    const bare = temp();
    mkdirSync(path.join(bare, 'pack'));
    writeFileSync(path.join(bare, 'pack', 'acc.config.yaml'), '');
    expect(packagedAccRoot(pathToFileURL(path.join(bare, 'dist', 'x.js')).href)).toBeNull();
  });
});

describe('findAccRoot', () => {
  it('only walks up and ignores ACC_ROOT and machine.yaml', () => {
    expect(() => findAccRoot(temp())).toThrow();
  });
});

describe('the clone fallback', () => {
  // root.ts resolves the clone from its own location, so a move to another folder depth breaks it. These fail then.
  it('finds the clone from the folder this module sits in (packages/core/src/config is four folders deep)', () => {
    const here = pathToFileURL(path.join(import.meta.dirname, 'root.ts')).href;
    const found = describeAccRoot(temp(), { env: { ACC_HOME: temp() }, packagedFrom: here });
    expect(found).toEqual({ root: path.resolve(import.meta.dirname, '..', '..', '..', '..'), source: 'clone' });
  });

  it('also finds a clone three folders above a bundle', () => {
    const clone = makeRoot(temp());
    mkdirSync(path.join(clone, 'a', 'b', 'dist'), { recursive: true });
    const from = pathToFileURL(path.join(clone, 'a', 'b', 'dist', 'index.js')).href;
    expect(describeAccRoot(temp(), { env: { ACC_HOME: temp() }, packagedFrom: from })).toEqual({ root: clone, source: 'clone' });
  });
});
