import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { libraryDir, loadMcpServers, loadRegistry } from '../config/load.js';

let home: string;
let root: string;
let before: string | undefined;

function put(file: string, text: string): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}

beforeEach(() => {
  before = process.env.ACC_HOME;
  home = mkdtempSync(path.join(tmpdir(), 'acc-lib-home-'));
  root = mkdtempSync(path.join(tmpdir(), 'acc-lib-root-'));
  process.env.ACC_HOME = home;
});
afterEach(() => {
  if (before === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = before;
});

describe('library folder', () => {
  it('is under ACC_HOME', () => {
    expect(libraryDir()).toBe(path.join(home, 'library'));
  });

  it('adds installed rules, skills and prompts to the registry, and the registry wins an id clash', () => {
    put(path.join(root, 'registry', 'skills', 'same', 'SKILL.md'), '---\nname: same\ndescription: from registry\n---\nr');
    put(path.join(home, 'library', 'skills', 'same', 'SKILL.md'), '---\nname: same\ndescription: from library\n---\nl');
    put(path.join(home, 'library', 'skills', 'extra', 'SKILL.md'), '---\nname: extra\ndescription: Extra\n---\nx');
    put(path.join(home, 'library', 'rules', 'r.md'), '---\nid: r\ntitle: R\nactivation: manual\n---\nbody');
    put(path.join(home, 'library', 'prompts', 'p.md'), '---\nid: p\ntitle: P\ndescription: ""\n---\nbody');
    const registry = loadRegistry(root);
    expect(registry.skills.map((skill) => `${skill.name}:${skill.description}`)).toEqual(['extra:Extra', 'same:from registry']);
    expect(registry.rules.map((rule) => rule.id)).toContain('r');
    expect(registry.prompts.map((prompt) => prompt.id)).toEqual(['p']);
  });

  it('skips a damaged installed file instead of failing every sync', () => {
    put(path.join(home, 'library', 'skills', 'broken', 'SKILL.md'), '---\nname: broken\n---\nno description');
    expect(loadRegistry(root).skills).toEqual([]);
  });

  it('reads installed MCP servers after the registry ones', () => {
    put(path.join(root, 'registry', 'mcp', 'servers.yaml'), 'servers:\n  a:\n    command: acc\n');
    put(path.join(home, 'library', 'mcp', 'servers.yaml'), 'servers:\n  a:\n    command: other\n  b:\n    url: https://example.com/mcp\n');
    expect(loadMcpServers(root)).toEqual([
      { id: 'a', command: 'acc' },
      { id: 'b', url: 'https://example.com/mcp' },
    ]);
  });
});
