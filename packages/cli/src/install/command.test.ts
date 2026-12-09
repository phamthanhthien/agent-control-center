import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installCommand, trashCommand, uninstallCommand } from './command.js';
import type { InstallContext } from './service.js';

let home: string;
let ctx: InstallContext;
let before: string | undefined;
let source: string;

function put(file: string, text: string): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}

beforeEach(() => {
  before = process.env.ACC_HOME;
  home = mkdtempSync(path.join(tmpdir(), 'acc-install-cli-'));
  process.env.ACC_HOME = home;
  const accRoot = mkdtempSync(path.join(tmpdir(), 'acc-install-cli-root-'));
  put(
    path.join(accRoot, 'acc.config.yaml'),
    'schemaVersion: 1\nrulesVersion: 0.0.1\nowner: me\nsource: { type: local }\ntargets:\n  - { id: cursor, use: "builtin:cursor", enabled: true }\n'
  );
  source = path.join(home, 'src', 'tidy');
  put(path.join(source, 'SKILL.md'), '---\nname: tidy\ndescription: Tidy up\n---\nbody');
  ctx = { accRoot, fetch: { allowPath: true } };
});
afterEach(() => {
  if (before === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = before;
});

describe('acc install', () => {
  it('prints usage for no arguments', async () => {
    expect(await installCommand([], { ctx })).toContain('acc install <github-url');
  });

  it('previews with --dry-run and writes nothing', async () => {
    const text = await installCommand([source, '--dry-run'], { ctx });
    expect(text).toContain('skill:tidy');
    expect(text).toContain('agents: cursor');
    expect(text).toContain('Dry run');
    expect(existsSync(path.join(home, 'library'))).toBe(false);
  });

  it('does not install without a confirmation when there is no terminal', async () => {
    const text = await installCommand([source], { ctx });
    expect(text).toContain('Nothing installed');
    expect(existsSync(path.join(home, 'library'))).toBe(false);
  });

  it('installs with --yes, lists, removes and restores', async () => {
    expect(await installCommand([source, '--yes'], { ctx })).toContain('Installed skill:tidy');
    expect(existsSync(path.join(home, 'library', 'skills', 'tidy', 'SKILL.md'))).toBe(true);
    expect(await installCommand(['list'], { ctx })).toContain('skill:tidy');
    const listed = JSON.parse(await installCommand(['list', '--json'], { ctx })) as { key: string; modified: boolean }[];
    expect(listed[0]).toMatchObject({ key: 'skill:tidy', modified: false });
    const removed = await uninstallCommand(['skill:tidy', '--yes'], { ctx });
    const id = /id (\S+)\)/.exec(removed)?.[1];
    expect(id).toBeTruthy();
    expect(await trashCommand(['list'], { ctx })).toContain('skill:tidy');
    expect(await trashCommand(['restore', id ?? ''], { ctx })).toContain('Restored skill:tidy');
    expect(await trashCommand(['list'], { ctx })).toContain('empty');
  });

  it('refuses --json without --yes or --dry-run, and a bad --rename', async () => {
    await expect(installCommand([source, '--json'], { ctx })).rejects.toThrow(/--json needs --yes/);
    await expect(installCommand([source, '--yes', '--rename', 'oops'], { ctx })).rejects.toThrow(/--rename expects/);
  });

  it('reads an MCP JSON paste and shows what it would run', async () => {
    const text = await installCommand(['{"mcpServers":{"files":{"command":"npx","args":["-y","x"]}}}', '--dry-run'], { ctx });
    expect(text).toContain('Commands an MCP server would run');
    expect(text).toContain('files: npx -y x');
  });
});
