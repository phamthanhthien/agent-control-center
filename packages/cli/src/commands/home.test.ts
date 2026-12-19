import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { initAcc, readMachine, syncRepo } from './engine.js';
import { addHome, listHomes, looksLikeRemote, previewHomeAdd, removeHome } from './home.js';
import { HOME_USAGE, homeCommand } from './home-command.js';
import { lintAll } from './commands.js';
import { machineHomes } from '@acc/core';

const cwd = process.cwd();
const previous = process.env.ACC_HOME;
let root: string;
let homeDir: string;

function write(file: string, text: string): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}

const rule = (id: string, activation = 'always'): string => `---\nid: ${id}\ntitle: ${id}\nactivation: ${activation}\n---\nbody\n`;

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'acc-root-'));
  homeDir = path.join(mkdtempSync(path.join(tmpdir(), 'acc-homerepo-')), 'my-home');
  process.env.ACC_HOME = mkdtempSync(path.join(tmpdir(), 'acc-home-'));
  write(
    path.join(root, 'acc.config.yaml'),
    `schemaVersion: 1\nrulesVersion: 1.0.0\nowner: me\nsource: { type: local, path: . }\ndefaults: { delivery: local, scope: workspace, contentMode: hybrid }\ntargets:\n  - { id: cursor, use: builtin:cursor, enabled: true }\n`
  );
  write(
    path.join(root, 'registry/bootstrap/acc-bootstrap.md'),
    `---\nid: acc-bootstrap\ntitle: boot\nactivation: always\ncritical: true\nlocked: true\ntags: []\npriority: 0\n---\nCall get_rules.\n`
  );
  write(path.join(homeDir, 'acc.home.yaml'), 'schemaVersion: 1\nid: acme\ntitle: Acme web\n');
  write(path.join(homeDir, 'registry/rules/a.md'), rule('home-a'));
  write(path.join(homeDir, 'registry/rules/b.md'), rule('home-b', 'manual'));
  process.chdir(root);
  initAcc(root);
});

afterEach(() => {
  process.chdir(cwd);
  if (previous === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = previous;
  rmSync(root, { recursive: true, force: true });
});

describe('acc home', () => {
  it('recognizes git remotes but not Windows or POSIX paths', () => {
    expect(looksLikeRemote('https://github.com/acme/home.git')).toBe(true);
    expect(looksLikeRemote('ssh://git@github.com/acme/home.git')).toBe(true);
    expect(looksLikeRemote('git@github.com:acme/home.git')).toBe(true);
    expect(looksLikeRemote('C:\\Users\\me\\home')).toBe(false);
    expect(looksLikeRemote('/Users/me/home')).toBe(false);
    expect(looksLikeRemote('./relative/home')).toBe(false);
  });

  it('add shows the preview, writes machine.yaml and keeps the rest of it', async () => {
    const before = readMachine();
    const output = await homeCommand(['add', homeDir, '--yes'], { yes: true });
    expect(output).toContain('home acme (Acme web)');
    expect(output).toContain('2 rules');
    expect(output).toContain('alwaysApply): home-a');
    expect(output).toContain('added acme');
    expect(machineHomes()).toEqual([{ id: 'acme', dir: path.resolve(homeDir) }]);
    expect(readMachine()?.machineId).toBe(before?.machineId);
    expect(readFileSync(path.join(process.env.ACC_HOME as string, 'machine.yaml'), 'utf8')).toContain('homes:');
  });

  it('without --yes and without a terminal it adds nothing', async () => {
    const output = await homeCommand(['add', homeDir], { yes: false });
    expect(output).toContain('Not added');
    expect(machineHomes()).toEqual([]);
  });

  it('list shows each home, as text and as JSON, and reports a missing folder', async () => {
    expect(await homeCommand(['list'], { yes: false })).toContain('no homes');
    await homeCommand(['add', homeDir, '--yes'], { yes: true });
    const text = await homeCommand(['list'], { yes: false });
    expect(text).toContain('acme  Acme web');
    expect(text).toContain('2 rules, 0 skills');
    const json = JSON.parse(await homeCommand(['list', '--json'], { yes: false })) as { id: string; status: string }[];
    expect(json).toMatchObject([{ id: 'acme', status: 'ok' }]);
    rmSync(homeDir, { recursive: true, force: true });
    expect(listHomes()).toMatchObject([{ id: 'acme', status: 'missing' }]);
    expect(lintAll(root).some((issue) => issue.file === 'home:acme' && /folder not found/.test(issue.message))).toBe(true);
  });

  it('remove forgets the home and leaves the folder alone', async () => {
    await homeCommand(['add', homeDir, '--yes'], { yes: true });
    await expect(homeCommand(['remove', 'acme', '--delete', '--yes'], { yes: true })).rejects.toThrow('never deletes');
    expect(machineHomes()).toHaveLength(1);
    const output = await homeCommand(['remove', 'acme'], { yes: false });
    expect(output).toContain('removed acme');
    expect(machineHomes()).toEqual([]);
    expect(readFileSync(path.join(homeDir, 'acc.home.yaml'), 'utf8')).toContain('acme');
    expect(readFileSync(path.join(process.env.ACC_HOME as string, 'machine.yaml'), 'utf8')).not.toContain('homes');
    await expect(homeCommand(['remove', 'acme'], { yes: false })).rejects.toThrow('Unknown home');
    await expect(homeCommand(['remove', 'acme', '--delete'], { yes: false })).rejects.toThrow('Unknown home');
  });

  it('refuses a duplicate id, a duplicate folder, a remote, a missing folder and --ref', async () => {
    await homeCommand(['add', homeDir, '--yes'], { yes: true });
    await expect(homeCommand(['add', homeDir, '--yes'], { yes: true })).rejects.toThrow(/already added/);
    const other = path.join(path.dirname(homeDir), 'other');
    write(path.join(other, 'acc.home.yaml'), 'schemaVersion: 1\nid: acme\n');
    expect(() => previewHomeAdd(other, machineHomes())).toThrow(/id acme is already added/);
    expect(() => previewHomeAdd('git@github.com:acme/home.git', [])).toThrow(/is a git remote, not a folder/);
    expect(() => previewHomeAdd(path.join(root, 'nope'), [])).toThrow(/Not a folder/);
    await expect(homeCommand(['add', homeDir, '--ref', 'main'], { yes: true })).rejects.toThrow(/--ref/);
  });

  it('refuses a folder without a valid acc.home.yaml or with hooks, MCP servers or tools', () => {
    const empty = path.join(path.dirname(homeDir), 'empty');
    mkdirSync(empty);
    expect(() => previewHomeAdd(empty, [])).toThrow(/acc.home.yaml not found/);
    write(path.join(homeDir, 'registry/hooks/x.json'), '{}');
    expect(() => previewHomeAdd(homeDir, [])).toThrow(/cannot hold hooks/);
  });

  it('refuses a home that tries to replace a locked rule', () => {
    write(path.join(root, 'registry/rules/base/keep.md'), `---\nid: keep\ntitle: keep\nactivation: always\nlocked: true\n---\nx\n`);
    write(path.join(homeDir, 'registry/rules/keep.md'), rule('keep'));
    expect(() => previewHomeAdd(homeDir, [])).toThrow(/locked/);
  });

  it('needs acc init first', () => {
    rmSync(path.join(process.env.ACC_HOME as string, 'machine.yaml'));
    expect(() => addHome({ id: 'acme', dir: homeDir })).toThrow(/acc init/);
    expect(() => removeHome('acme')).toThrow(/acc init/);
  });

  it('acc init keeps the homes list', async () => {
    await homeCommand(['add', homeDir, '--yes'], { yes: true });
    initAcc(root);
    expect(machineHomes()).toHaveLength(1);
  });

  it('prints the usage for a missing or unknown subcommand', async () => {
    expect(await homeCommand([], { yes: false })).toBe(HOME_USAGE);
    expect(await homeCommand(['add'], { yes: false })).toBe(HOME_USAGE);
    expect(await homeCommand(['remove'], { yes: false })).toBe(HOME_USAGE);
    expect(await homeCommand(['frobnicate'], { yes: false })).toBe(HOME_USAGE);
  });

  it('leaves acc sync alone for a repo that no manifest describes', async () => {
    await homeCommand(['add', homeDir, '--yes'], { yes: true });
    const repo = mkdtempSync(path.join(tmpdir(), 'acc-repo-'));
    execFileSync('git', ['init', '-q'], { cwd: repo });
    const result = await syncRepo(repo, {});
    expect(JSON.stringify(result)).not.toContain('home-a');
    rmSync(repo, { recursive: true, force: true });
  });
});
