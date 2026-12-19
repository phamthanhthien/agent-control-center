import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { homeOfSourcePath, homeSourceFile, loadRegistryWithHomes } from './home-catalog.js';

const rule = (id: string, extra = '', body = 'body'): string => `---\nid: ${id}\ntitle: ${id}\nactivation: always\n${extra}---\n${body}\n`;
const skill = (name: string, body = 'body'): string => `---\nname: ${name}\ndescription: d\n---\n${body}\n`;
const prompt = (id: string): string => `---\nid: ${id}\ntitle: ${id}\ndescription: d\n---\nbody\n`;

let tmp: string;
let base: string;
let acc: string | undefined;

function put(root: string, relative: string, content: string): void {
  const file = path.join(root, ...relative.split('/'));
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
}

function makeHome(id: string, files: Record<string, string> = {}): { id: string; dir: string } {
  const dir = path.join(tmp, `home-${id}`);
  put(dir, 'acc.home.yaml', `schemaVersion: 1\nid: ${id}\n`);
  for (const [relative, content] of Object.entries(files)) put(dir, relative, content);
  return { id, dir };
}

beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), 'acc-home-catalog-'));
  base = path.join(tmp, 'base');
  acc = process.env.ACC_HOME;
  process.env.ACC_HOME = path.join(tmp, 'acchome');
  put(base, 'registry/rules/shared.md', rule('shared', '', 'base shared'));
  put(base, 'registry/rules/keep.md', rule('keep', 'locked: true\n', 'base keep'));
  put(base, 'registry/skills/s1/SKILL.md', skill('s1', 'base skill'));
  put(base, 'registry/bootstrap/acc-bootstrap.md', rule('acc-bootstrap', 'locked: true\n', 'bootstrap'));
});

afterEach(() => {
  if (acc === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = acc;
  rmSync(tmp, { recursive: true, force: true });
});

describe('loadRegistryWithHomes', () => {
  it('is the base registry when no home is added', () => {
    const registry = loadRegistryWithHomes(base, []);
    expect(registry.rules.map((item) => item.id)).toEqual(['keep', 'shared']);
    expect(registry.skills.map((item) => item.name)).toEqual(['s1']);
  });

  it('adds the items of a home with their home: source path and lets them replace a base item', () => {
    const entry = makeHome('acme', {
      'registry/rules/extra.md': rule('extra'),
      'registry/rules/shared.md': rule('shared', '', 'home shared'),
      'registry/skills/s2/SKILL.md': skill('s2'),
      'registry/prompts/p1.md': prompt('p1'),
    });
    const registry = loadRegistryWithHomes(base, [entry]);
    const byId = new Map(registry.rules.map((item) => [item.id, item]));
    expect(byId.get('extra')?.sourcePath).toBe('home:acme/registry/rules/extra.md');
    expect(byId.get('shared')?.body.trim()).toBe('home shared');
    expect(byId.get('shared')?.sourcePath).toBe('home:acme/registry/rules/shared.md');
    expect(byId.get('keep')?.sourcePath).toBe('registry/rules/keep.md');
    expect(registry.skills.map((item) => item.name)).toEqual(['s1', 's2']);
    expect(registry.skills.find((item) => item.name === 's2')?.sourcePath).toBe('home:acme/registry/skills/s2/SKILL.md');
    expect(registry.prompts.map((item) => item.sourcePath)).toEqual(['home:acme/registry/prompts/p1.md']);
  });

  it('never lets a home replace a locked rule', () => {
    const entry = makeHome('acme', { 'registry/rules/keep.md': rule('keep', '', 'home keep') });
    const keep = loadRegistryWithHomes(base, [entry]).rules.find((item) => item.id === 'keep');
    expect(keep?.body.trim()).toBe('base keep');
    expect(keep?.sourcePath).toBe('registry/rules/keep.md');
  });

  it('gives an id held by two homes to the one added first', () => {
    const first = makeHome('first', { 'registry/rules/dup.md': rule('dup', '', 'from first') });
    const second = makeHome('second', { 'registry/rules/dup.md': rule('dup', '', 'from second'), 'registry/rules/only-second.md': rule('only-second') });
    const rules = loadRegistryWithHomes(base, [first, second]).rules;
    expect(rules.filter((item) => item.id === 'dup').map((item) => item.sourcePath)).toEqual(['home:first/registry/rules/dup.md']);
    expect(rules.some((item) => item.id === 'only-second')).toBe(true);
  });

  it('skips a home that is missing, broken or registered under another id', () => {
    const gone = { id: 'gone', dir: path.join(tmp, 'not-there') };
    const broken = makeHome('broken');
    put(broken.dir, 'acc.home.yaml', 'schemaVersion: 2\n');
    const renamed = { ...makeHome('real', { 'registry/rules/x.md': rule('x') }), id: 'other' };
    const registry = loadRegistryWithHomes(base, [gone, broken, renamed]);
    expect(registry.rules.map((item) => item.id)).toEqual(['keep', 'shared']);
  });

  it('reads the added homes of this machine by default', () => {
    const entry = makeHome('acme', { 'registry/rules/extra.md': rule('extra') });
    put(process.env.ACC_HOME as string, 'machine.yaml', `homes:\n  - id: acme\n    dir: ${JSON.stringify(entry.dir)}\n`);
    expect(loadRegistryWithHomes(base).rules.map((item) => item.id)).toContain('extra');
  });

  it('does not follow a link that leaves the home', () => {
    const outside = path.join(tmp, 'outside');
    put(outside, 'leak.md', rule('leak'));
    const entry = makeHome('acme');
    mkdirSync(path.join(entry.dir, 'registry', 'rules'), { recursive: true });
    try {
      symlinkSync(path.join(outside, 'leak.md'), path.join(entry.dir, 'registry', 'rules', 'leak.md'));
    } catch {
      return; // Creating links needs a privilege on some Windows setups.
    }
    expect(loadRegistryWithHomes(base, [entry]).rules.some((item) => item.id === 'leak')).toBe(false);
  });
});

describe('home source paths', () => {
  it('names the home of a home: path and nothing else', () => {
    expect(homeOfSourcePath('home:acme/registry/rules/x.md')).toBe('acme');
    expect(homeOfSourcePath('registry/rules/x.md')).toBeNull();
    expect(homeOfSourcePath('home:acme')).toBeNull();
  });

  it('maps a home: path back to its file and refuses an unknown home or a path that escapes', () => {
    const entry = makeHome('acme', { 'registry/rules/x.md': rule('x') });
    expect(homeSourceFile('home:acme/registry/rules/x.md', [entry])).toBe(path.join(entry.dir, 'registry', 'rules', 'x.md'));
    expect(homeSourceFile('home:other/registry/rules/x.md', [entry])).toBeNull();
    expect(homeSourceFile('home:acme/../escape.md', [entry])).toBeNull();
    expect(homeSourceFile('registry/rules/x.md', [entry])).toBeNull();
  });
});
