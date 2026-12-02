import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ToolRegistryError, loadTools, toolEnabled, toolMcpArgs } from './index.js';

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
    expect(Object.keys(byId)).toEqual(['archify', 'codegraph', 'figma', 'speckit']);
    expect([byId.codegraph?.default, byId.archify?.default, byId.speckit?.default, byId.figma?.default]).toEqual([true, true, false, false]);
    expect(toolMcpArgs(byId.codegraph as never)).toEqual(['serve', '--mcp', '--no-telemetry']);
    expect(byId.codegraph?.privacy.env).toMatchObject({ CODEGRAPH_TELEMETRY: '0' });
    expect(byId.figma?.mcp?.gateway).toBe(true);
    expect(byId.speckit?.prereqs).toEqual(['uv']);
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
