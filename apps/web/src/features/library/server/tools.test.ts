import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readToolsData } from './tools';

const previousHome = process.env.ACC_HOME;
const cwd = process.cwd();
let root = '';

function put(file: string, text: string): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}

const GOOD = `id: demo
name: Demo
description: A demo tool.
version: 1.2.3
default: true
kinds: [cli, mcp]
install: { method: npm, package: demo-pkg, bin: demo }
mcp: { command: demo, args: [serve], gateway: true }
`;

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'acc-tools-root-'));
  process.env.ACC_HOME = mkdtempSync(path.join(tmpdir(), 'acc-tools-home-'));
  put(path.join(root, 'acc.config.yaml'), 'schemaVersion: 1\nrulesVersion: 1.0.0\nowner: me\nsource: { type: local, path: . }\ntargets: []\n');
  process.chdir(root);
});

afterEach(() => {
  process.chdir(cwd);
  if (previousHome === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = previousHome;
});

describe('readToolsData', () => {
  it('lists a tool with its pinned version and "not installed" when the machine has no record', async () => {
    put(path.join(root, 'registry/tools/demo.yaml'), GOOD);
    const data = await readToolsData();
    expect(data.error).toBeNull();
    expect(data.tools).toHaveLength(1);
    expect(data.tools[0]).toMatchObject({
      id: 'demo',
      version: '1.2.3',
      defaultOn: true,
      installed: null,
      install: { method: 'npm', package: 'demo-pkg' },
      mcp: { target: 'demo serve', transport: 'stdio', gateway: true },
      workspaces: [],
    });
  });

  it('reports the installed version from the tool state', async () => {
    put(path.join(root, 'registry/tools/demo.yaml'), GOOD);
    put(
      path.join(process.env.ACC_HOME ?? '', 'tools/state.json'),
      JSON.stringify({ tools: { demo: { version: '1.2.0', installedAt: '2026-01-01T00:00:00.000Z' } } })
    );
    expect((await readToolsData()).tools[0]?.installed).toBe('1.2.0');
  });

  it('returns the ToolRegistryError message instead of throwing when a file is invalid', async () => {
    put(path.join(root, 'registry/tools/bad.yaml'), 'id: bad\nname: Bad\n');
    const data = await readToolsData();
    expect(data.tools).toEqual([]);
    expect(data.error).toContain('registry/tools/bad.yaml');
  });
});
