import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ToolRegistryError, loadTools, resolveToolBin, toolEnabled, toolMcpArgs } from './index.js';

function registryWith(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), 'acc-tools-'));
  mkdirSync(path.join(root, 'registry/tools'), { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(root, 'registry/tools', name), text);
  return root;
}

const minimal = (extra = ''): string =>
  `id: demo\nname: Demo\ndescription: A demo\nversion: '1.0.0'\ndefault: false\nkinds: [cli]\ninstall: { method: none }\n${extra}`;

describe('tool registry', () => {
  it('loads the tools of this repo with the owner defaults', () => {
    const tools = loadTools(process.cwd());
    const byId = Object.fromEntries(tools.map((tool) => [tool.id, tool]));
    expect(Object.keys(byId)).toEqual(['archify', 'codegraph', 'figma', 'shadcn', 'speckit']);
    expect([byId.codegraph?.default, byId.archify?.default, byId.speckit?.default, byId.figma?.default, byId.shadcn?.default]).toEqual([
      true,
      true,
      false,
      false,
      false,
    ]);
    expect(toolMcpArgs(byId.codegraph as never)).toEqual(['serve', '--mcp']);
    expect(byId.codegraph?.privacy.env).toMatchObject({ CODEGRAPH_TELEMETRY: '0' });
    expect(byId.figma?.mcp?.gateway).toBe(true);
    expect(byId.speckit?.prereqs).toEqual(['uv']);
    expect(byId.shadcn?.mcp).toEqual({ command: 'npx', args: ['shadcn@latest', 'mcp'], gateway: false });
  });

  it('vendors Archify 3.3.4 with its licence files and the update switches off', () => {
    const archify = loadTools(process.cwd()).find((tool) => tool.id === 'archify');
    expect(archify?.version).toBe('3.3.4');
    expect(archify?.privacy.env).toMatchObject({ ARCHIFY_UPDATE_CHECK_DISABLED: '1', ARCHIFY_UPDATE_NOTICE_DISABLED: '1' });
    const vendor = path.join(process.cwd(), 'registry/tools/vendor/archify');
    for (const name of ['LICENSE', 'NOTICE', 'LICENSE-MIT', 'SKILL.md']) expect(existsSync(path.join(vendor, name))).toBe(true);
    // Only the separate archify-pr skill stays out.
    expect(existsSync(path.join(vendor, '../archify-pr'))).toBe(false);
  });

  it('keeps the ACC patch that switches the vendored Archify update check off by default', () => {
    const entry = readFileSync(path.join(process.cwd(), 'registry/tools/vendor/archify/bin/archify.mjs'), 'utf8');
    expect(entry).toContain("process.env.ARCHIFY_UPDATE_CHECK_DISABLED ??= '1';");
    expect(entry).toContain("process.env.ARCHIFY_UPDATE_NOTICE_DISABLED ??= '1';");
  });

  it('rejects a bad file instead of skipping it', () => {
    expect(() => loadTools(registryWith({ 'demo.yaml': minimal('kinds: [mcp]\n').replace('kinds: [cli]\n', '') }))).toThrow(ToolRegistryError);
    expect(() => loadTools(registryWith({ 'other.yaml': minimal() }))).toThrow(/id must match the file name/);
    expect(() => loadTools(registryWith({ 'demo.yaml': minimal('data: [{ path: ../x }]\n') }))).toThrow(/inside the repo/);
    expect(() => loadTools(registryWith({ 'demo.yaml': minimal().replace('method: none', 'method: npm') }))).toThrow(/package/);
  });

  it('uses the stored choice before the default', () => {
    expect(toolEnabled({ id: 'a', default: true }, {})).toBe(true);
    expect(toolEnabled({ id: 'a', default: true }, { a: false })).toBe(false);
    expect(toolEnabled({ id: 'a', default: false }, { a: true })).toBe(true);
  });
});

it('resolves installed npm binaries and repairs old extensionless records', () => {
  const home = mkdtempSync(path.join(tmpdir(), 'acc-bins-'));
  const def = loadTools(process.cwd()).find((tool) => tool.id === 'codegraph')!;
  const base = path.join(home, 'tools', def.id, 'node_modules', '.bin', 'codegraph');
  const shim = `${base}${process.platform === 'win32' ? '.cmd' : ''}`;
  mkdirSync(path.dirname(shim), { recursive: true });
  writeFileSync(shim, '');
  mkdirSync(path.join(home, 'tools'), { recursive: true });
  writeFileSync(path.join(home, 'tools', 'state.json'), JSON.stringify({ tools: { codegraph: { bin: base } } }));
  expect(resolveToolBin(def, home)).toBe(shim);
  writeFileSync(path.join(home, 'tools', 'state.json'), '{}');
  expect(resolveToolBin(def, home)).toBe(shim);
});
