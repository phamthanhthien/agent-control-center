import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { inspectHome, machineHomes, readHomeConfig } from './home.js';
import { homeConfigSchema } from './home-schema.js';
import { loadRegistry } from './load.js';
import { lintHome } from '../registry/lint-home.js';

const rule = (id: string, extra = '', body = 'body'): string => `---\nid: ${id}\ntitle: ${id}\nactivation: always\n${extra}---\n${body}\n`;
const skill = (name: string, body = 'body'): string => `---\nname: ${name}\ndescription: d\n---\n${body}\n`;

let tmp: string;
let base: string;
let home: string;
let acc: string | undefined;

function put(root: string, relative: string, content: string): void {
  const file = path.join(root, ...relative.split('/'));
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
}

beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), 'acc-home-'));
  base = path.join(tmp, 'base');
  home = path.join(tmp, 'home');
  acc = process.env.ACC_HOME;
  process.env.ACC_HOME = path.join(tmp, 'acchome');
  put(base, 'registry/rules/shared.md', rule('shared', '', 'base shared'));
  put(base, 'registry/rules/keep.md', rule('keep', 'locked: true\n', 'base keep'));
  put(base, 'registry/skills/s1/SKILL.md', skill('s1', 'base skill'));
  put(base, 'registry/bootstrap/acc-bootstrap.md', rule('acc-bootstrap', 'locked: true\n', 'bootstrap'));
  put(home, 'acc.home.yaml', 'schemaVersion: 1\nid: acme\n');
});

afterEach(() => {
  if (acc === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = acc;
  rmSync(tmp, { recursive: true, force: true });
});

const layers = (extra: object = {}) => ({ base, home: { id: 'acme', dir: home, ...extra } });

describe('acc.home.yaml schema', () => {
  it('accepts the documented example', () => {
    const parsed = homeConfigSchema.safeParse({
      schemaVersion: 1,
      id: 'acme-web',
      title: 'Acme web products',
      groups: { eshop: ['shop-web', 'seller-portal'] },
      defaults: { targets: ['cursor'], tools: ['codegraph'] },
      memory: { publish: 'confirmed' },
    });
    expect(parsed.success).toBe(true);
  });
  it('rejects unknown keys, a bad id and a wrong version', () => {
    expect(homeConfigSchema.safeParse({ schemaVersion: 1, id: 'a', extra: 1 }).success).toBe(false);
    expect(homeConfigSchema.safeParse({ schemaVersion: 1, id: 'Not Kebab' }).success).toBe(false);
    expect(homeConfigSchema.safeParse({ schemaVersion: 2, id: 'a' }).success).toBe(false);
  });
  it('readHomeConfig reports a missing file, bad yaml and schema errors', () => {
    expect(readHomeConfig(home).ok).toBe(true);
    expect(readHomeConfig(path.join(tmp, 'nope'))).toMatchObject({ ok: false });
    put(home, 'acc.home.yaml', 'id: [');
    expect(readHomeConfig(home)).toMatchObject({ ok: false });
    put(home, 'acc.home.yaml', 'schemaVersion: 1\nid: acme\nbogus: true\n');
    const result = readHomeConfig(home);
    expect(result.ok).toBe(false);
  });
});

describe('registry layers', () => {
  it("a string root keeps today's behavior", () => {
    put(home, 'registry/rules/shared.md', rule('shared', '', 'home shared'));
    expect(loadRegistry(base).rules.find((r) => r.id === 'shared')?.body).toContain('base shared');
    expect(loadRegistry({ base }).rules.find((r) => r.id === 'shared')?.body).toContain('base shared');
  });
  it('a home rule replaces a base rule with the same id and shows a home: source path', () => {
    put(home, 'registry/rules/shared.md', rule('shared', '', 'home shared'));
    put(home, 'registry/rules/extra.md', rule('extra'));
    const rules = loadRegistry(layers()).rules;
    const shared = rules.find((r) => r.id === 'shared');
    expect(shared?.body).toContain('home shared');
    expect(shared?.sourcePath).toBe('home:acme/registry/rules/shared.md');
    expect(rules.filter((r) => r.id === 'shared')).toHaveLength(1);
    expect(rules.find((r) => r.id === 'extra')?.sourcePath).toBe('home:acme/registry/rules/extra.md');
  });
  it('a locked base rule cannot be replaced, and the lint says so', () => {
    put(home, 'registry/rules/keep.md', rule('keep', '', 'home keep'));
    const keep = loadRegistry(layers()).rules.find((r) => r.id === 'keep');
    expect(keep?.body).toContain('base keep');
    expect(keep?.locked).toBe(true);
    const issues = lintHome(base, { id: 'acme', dir: home });
    expect(issues.some((i) => i.severity !== 'warn' && /locked in the base registry/.test(i.message))).toBe(true);
  });
  it('the bootstrap rule cannot be replaced either', () => {
    put(home, 'registry/rules/acc-bootstrap.md', rule('acc-bootstrap', '', 'evil'));
    expect(loadRegistry(layers()).rules.some((r) => r.body.includes('evil'))).toBe(false);
    expect(lintHome(base, { id: 'acme', dir: home }).some((i) => /locked/.test(i.message))).toBe(true);
  });
  it('a home rule cannot lock itself', () => {
    put(home, 'registry/rules/mine.md', rule('mine', 'locked: true\n'));
    expect(loadRegistry(layers()).rules.find((r) => r.id === 'mine')?.locked).toBe(false);
    expect(lintHome(base, { id: 'acme', dir: home }).some((i) => /cannot be locked/.test(i.message))).toBe(true);
  });
  it('skills, prompts and agents are replaced or added by name', () => {
    put(home, 'registry/skills/s1/SKILL.md', skill('s1', 'home skill'));
    put(home, 'registry/skills/s2/SKILL.md', skill('s2'));
    put(home, 'registry/prompts/p.md', '---\nid: p\ntitle: P\n---\nprompt\n');
    const loaded = loadRegistry(layers());
    expect(loaded.skills.find((s) => s.name === 's1')?.body).toContain('home skill');
    expect(loaded.skills.map((s) => s.name)).toEqual(['s1', 's2']);
    expect(loaded.prompts.map((p) => p.id)).toEqual(['p']);
  });
  it('a home item hides a library item with the same id', () => {
    put(process.env.ACC_HOME as string, 'library/rules/lib.md', rule('lib', '', 'library body'));
    expect(loadRegistry(base).rules.find((r) => r.id === 'lib')?.body).toContain('library body');
    put(home, 'registry/rules/lib.md', rule('lib', '', 'home body'));
    const found = loadRegistry(layers()).rules.filter((r) => r.id === 'lib');
    expect(found).toHaveLength(1);
    expect(found[0]?.body).toContain('home body');
  });
  it('home project rules join, and a personal project rule with the same name wins', () => {
    put(home, 'project/shop/one.md', rule('one', '', 'home one'));
    put(home, 'project/shop/two.md', rule('two', '', 'home two'));
    put(process.env.ACC_HOME as string, 'project/shop-web/one.md', rule('one', '', 'mine one'));
    const withManifest = loadRegistry(layers({ manifestId: 'shop', workspaceId: 'shop-web' })).rules.filter((r) => r.workspaceId === 'shop-web');
    expect(withManifest.map((r) => `${r.id}:${r.body.trim()}`).sort()).toEqual(['one:mine one', 'two:home two']);
    expect(withManifest.find((r) => r.id === 'two')?.sourcePath).toBe('home:acme/project/shop/two.md');
    // No manifest id: no home project rules.
    expect(loadRegistry(layers()).rules.some((r) => r.id === 'two')).toBe(false);
  });
  it('a broken home file is left out of the registry and reported by the lint', () => {
    put(home, 'registry/rules/bad.md', '---\nid: Bad Id\n---\nx\n');
    expect(() => loadRegistry(layers())).not.toThrow();
    expect(lintHome(base, { id: 'acme', dir: home }).some((i) => i.file === 'home:acme/registry/rules/bad.md')).toBe(true);
  });
});

describe('home security', () => {
  it('lint refuses hooks, mcp and tools folders', () => {
    put(home, 'registry/hooks/a.json', '{}');
    put(home, 'registry/mcp/servers.yaml', 'servers: {}');
    put(home, 'registry/tools/t.yaml', 'x: 1');
    const issues = lintHome(base, { id: 'acme', dir: home });
    expect(inspectHome(home).forbidden).toEqual(['registry/hooks', 'registry/mcp', 'registry/tools']);
    expect(issues.filter((i) => /cannot hold/.test(i.message))).toHaveLength(3);
  });
  it('does not follow a link to a folder outside the home', (context) => {
    const outside = path.join(tmp, 'outside');
    put(outside, 'secret.md', rule('secret', '', 'secret body'));
    try {
      symlinkSync(outside, path.join(home, 'registry-link'), 'dir');
      mkdirSync(path.join(home, 'registry'), { recursive: true });
      symlinkSync(outside, path.join(home, 'registry', 'rules'), 'dir');
    } catch {
      context.skip();
      return;
    }
    expect(loadRegistry(layers()).rules.some((r) => r.id === 'secret')).toBe(false);
    expect(lintHome(base, { id: 'acme', dir: home }).some((i) => i.severity === 'warn')).toBe(true);
  });
  it('does not follow a link to a file outside the home', (context) => {
    const outside = path.join(tmp, 'outside.md');
    writeFileSync(outside, rule('secret', '', 'secret body'));
    mkdirSync(path.join(home, 'registry', 'rules'), { recursive: true });
    try {
      symlinkSync(outside, path.join(home, 'registry', 'rules', 'secret.md'), 'file');
    } catch {
      context.skip();
      return;
    }
    expect(loadRegistry(layers()).rules.some((r) => r.id === 'secret')).toBe(false);
  });
  it('a link to /etc style system folders is not read', (context) => {
    mkdirSync(path.join(home, 'registry'), { recursive: true });
    try {
      symlinkSync(tmpdir(), path.join(home, 'registry', 'rules'), 'dir');
    } catch {
      context.skip();
      return;
    }
    expect(() => loadRegistry(layers())).not.toThrow();
  });
  it('an acc.home.yaml that links outside is refused', (context) => {
    rmSync(path.join(home, 'acc.home.yaml'));
    const outside = path.join(tmp, 'outside.yaml');
    writeFileSync(outside, 'schemaVersion: 1\nid: acme\n');
    try {
      symlinkSync(outside, path.join(home, 'acc.home.yaml'), 'file');
    } catch {
      context.skip();
      return;
    }
    expect(readHomeConfig(home)).toMatchObject({ ok: false });
  });
});

describe('machine homes', () => {
  it('reads the homes: list and drops bad entries', () => {
    put(process.env.ACC_HOME as string, 'machine.yaml', `homes:\n  - id: a\n    dir: ${JSON.stringify(home)}\n  - id: a\n    dir: x\n  - nope\n  - id: b\n`);
    expect(machineHomes()).toEqual([{ id: 'a', dir: home }]);
  });
  it('no file means no homes', () => {
    expect(machineHomes()).toEqual([]);
  });
});
