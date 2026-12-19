import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { listConfigBackups, readConfigBackup } from '@acc/core';
import { bundleHook } from '../bundle.js';
import { mcpNoteStdout, mcpRepairNote, repairUserMcp } from './mcpRepair.js';

interface Env {
  root: string;
  home: string;
  accHome: string;
  node: string;
  bin: string;
}

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** A temp HOME and ACC_HOME with a fake node and a fake acc.js that both exist. Nothing here touches the real home folder. */
function setup(): Env {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'acc-mcprepair-')));
  roots.push(root);
  const home = path.join(root, 'home');
  const accHome = path.join(root, 'acc-home');
  const node = path.join(root, 'new bin', 'node');
  const bin = path.join(root, 'new pkg', 'bin', 'acc.js');
  for (const file of [node, bin]) {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, '');
  }
  chmodSync(node, 0o755);
  mkdirSync(path.join(accHome, 'bin'), { recursive: true });
  writeFileSync(path.join(accHome, 'bin', 'acc-cli.json'), JSON.stringify({ node, bin }));
  return { root, home, accHome, node, bin };
}

function writeJson(file: string, value: unknown): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

function readJson(file: string): { mcpServers: Record<string, { command?: string; args?: string[]; env?: unknown }>; keep?: unknown } {
  return JSON.parse(readFileSync(file, 'utf8')) as ReturnType<typeof readJson>;
}

const stale = { command: '/gone/nvm/v1/bin/node', args: ['/gone/nvm/v1/lib/acc/bin/acc.js', 'mcp', 'serve'] };

describe('repairUserMcp', () => {
  it('rewrites a stale ACC entry and keeps every other server and key', () => {
    const env = setup();
    const file = path.join(env.home, '.cursor', 'mcp.json');
    writeJson(file, { mcpServers: { other: { command: 'x', args: ['y'] }, 'agent-control-center': { ...stale, env: { A: '1' } } }, keep: { a: 1 } });
    expect(repairUserMcp({ home: env.home, accHome: env.accHome })).toEqual(['.cursor/mcp.json']);
    const parsed = readJson(file);
    expect(parsed.mcpServers['agent-control-center']).toEqual({ command: env.node, args: [env.bin, 'mcp', 'serve'], env: { A: '1' } });
    expect(parsed.mcpServers.other).toEqual({ command: 'x', args: ['y'] });
    expect(parsed.keep).toEqual({ a: 1 });
  });

  it('keeps tabs, CRLF and personal options while repairing a JSON entry', () => {
    const env = setup();
    const file = path.join(env.home, '.cursor', 'mcp.json');
    mkdirSync(path.dirname(file), { recursive: true });
    const entry = { ...stale, disabledTools: ['search'], env: { KEEP: 'value' } };
    const render = (server: typeof entry): string =>
      JSON.stringify({ mcpServers: { 'agent-control-center': server } }, null, '\t').replace(/\n/g, '\r\n') + '\r\n';
    writeFileSync(file, render(entry));
    expect(repairUserMcp({ home: env.home, accHome: env.accHome })).toEqual(['.cursor/mcp.json']);
    expect(readFileSync(file, 'utf8')).toBe(render({ ...entry, command: env.node, args: [env.bin, 'mcp', 'serve'] }));
  });

  it.skipIf(process.platform === 'win32')('keeps the 0600 mode of a user file and leaves no temp file behind', () => {
    const env = setup();
    const file = path.join(env.home, '.claude.json');
    writeJson(file, { mcpServers: { 'agent-control-center': stale } });
    chmodSync(file, 0o600);
    expect(repairUserMcp({ home: env.home, accHome: env.accHome })).toEqual(['.claude.json']);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(readdirSync(env.home)).toEqual(['.claude.json']);
  });

  it('repairs the target of a symlinked user file and keeps the link', (context) => {
    const env = setup();
    const target = path.join(env.home, 'dotfiles', 'cursor-mcp.json');
    writeJson(target, { mcpServers: { 'agent-control-center': stale } });
    const file = path.join(env.home, '.cursor', 'mcp.json');
    mkdirSync(path.dirname(file), { recursive: true });
    try {
      symlinkSync(target, file);
    } catch {
      return context.skip();
    }
    expect(repairUserMcp({ home: env.home, accHome: env.accHome })).toEqual(['.cursor/mcp.json']);
    expect(lstatSync(file).isSymbolicLink()).toBe(true);
    expect(readJson(target).mcpServers['agent-control-center']?.command).toBe(env.node);
  });

  it('repairs a moved CLI when node still exists, and a gone node when the CLI is fine', () => {
    const env = setup();
    const movedCli = path.join(env.home, '.kiro', 'settings', 'mcp.json');
    writeJson(movedCli, { mcpServers: { 'agent-control-center': { command: env.node, args: ['/old/place/bin/acc.js', 'mcp', 'serve'] } } });
    const goneNode = path.join(env.home, '.claude.json');
    writeJson(goneNode, { numStartups: 7, mcpServers: { 'agent-control-center': { command: '/gone/node', args: [env.bin, 'mcp', 'serve'] } } });
    expect(repairUserMcp({ home: env.home, accHome: env.accHome }).sort()).toEqual(['.claude.json', '.kiro/settings/mcp.json']);
    expect(readJson(movedCli).mcpServers['agent-control-center']?.args?.[0]).toBe(env.bin);
    expect(readJson(goneNode).mcpServers['agent-control-center']?.command).toBe(env.node);
    expect((JSON.parse(readFileSync(goneNode, 'utf8')) as { numStartups: number }).numStartups).toBe(7);
  });

  it('falls back to the running node when the recorded node is gone, and updates the pointer', () => {
    const env = setup();
    writeFileSync(path.join(env.accHome, 'bin', 'acc-cli.json'), JSON.stringify({ node: '/gone/node', bin: env.bin }));
    writeJson(path.join(env.home, '.cursor', 'mcp.json'), { mcpServers: { 'agent-control-center': stale } });
    expect(repairUserMcp({ home: env.home, accHome: env.accHome, execPath: env.node })).toEqual(['.cursor/mcp.json']);
    expect(readJson(path.join(env.home, '.cursor', 'mcp.json')).mcpServers['agent-control-center']?.command).toBe(env.node);
    expect((JSON.parse(readFileSync(path.join(env.accHome, 'bin', 'acc-cli.json'), 'utf8')) as { node: string }).node).toBe(env.node);
  });

  it('does nothing and does not rewrite the file when the entry is already correct', () => {
    const env = setup();
    const file = path.join(env.home, '.cursor', 'mcp.json');
    writeJson(file, { mcpServers: { 'agent-control-center': { command: env.node, args: [env.bin, 'mcp', 'serve'] } } });
    const old = new Date('2020-01-01T00:00:00Z');
    utimesSync(file, old, old);
    expect(repairUserMcp({ home: env.home, accHome: env.accHome })).toEqual([]);
    expect(statSync(file).mtimeMs).toBe(old.getTime());
  });

  it('leaves a bare acc entry, an entry that is not `mcp serve`, and a missing key alone', () => {
    const env = setup();
    const bare = path.join(env.home, '.cursor', 'mcp.json');
    writeJson(bare, { mcpServers: { 'agent-control-center': { command: 'acc', args: ['mcp', 'serve'] } } });
    const foreign = path.join(env.home, '.kiro', 'settings', 'mcp.json');
    writeJson(foreign, { mcpServers: { 'agent-control-center': { command: '/gone/other', args: ['--something'] } } });
    const empty = path.join(env.home, '.claude.json');
    writeJson(empty, { mcpServers: { other: stale } });
    const before = [bare, foreign, empty].map((file) => readFileSync(file, 'utf8'));
    expect(repairUserMcp({ home: env.home, accHome: env.accHome })).toEqual([]);
    expect([bare, foreign, empty].map((file) => readFileSync(file, 'utf8'))).toEqual(before);
  });

  it('never touches workspace files, tracked or not, only the four user-level files', () => {
    const env = setup();
    const repo = path.join(env.home, 'code', 'app');
    const workspaceFile = path.join(repo, '.cursor', 'mcp.json');
    writeJson(workspaceFile, { mcpServers: { 'agent-control-center': stale } });
    const mcpJson = path.join(repo, '.mcp.json');
    writeJson(mcpJson, { mcpServers: { 'agent-control-center': stale } });
    const before = [workspaceFile, mcpJson].map((file) => readFileSync(file, 'utf8'));
    expect(repairUserMcp({ home: env.home, accHome: env.accHome })).toEqual([]);
    expect([workspaceFile, mcpJson].map((file) => readFileSync(file, 'utf8'))).toEqual(before);
  });

  it.each(['\n', '\r\n'])('repairs the Codex table in the marked region with line endings %j', (eol) => {
    const env = setup();
    const file = path.join(env.home, '.codex', 'config.toml');
    mkdirSync(path.dirname(file), { recursive: true });
    const text = (command: string, script: string): string =>
      [
        'model = "x"',
        '',
        '[mcp_servers.mine]',
        'command = "/gone/mine"',
        'args = ["a"]',
        '',
        '# >>> agent-control-center',
        '[mcp_servers.library]',
        'command = "/gone/library"',
        'args = ["mcp", "serve"]',
        '',
        '[mcp_servers.agent-control-center]',
        `command = ${JSON.stringify(command)}`,
        `args = ${JSON.stringify([script, 'mcp', 'serve'])}`,
        '# <<< agent-control-center',
        '',
      ].join(eol);
    writeFileSync(file, text('/gone/node', '/gone/acc.js'));
    expect(repairUserMcp({ home: env.home, accHome: env.accHome })).toEqual(['.codex/config.toml']);
    expect(readFileSync(file, 'utf8')).toBe(text(env.node, env.bin));
    expect(repairUserMcp({ home: env.home, accHome: env.accHome })).toEqual([]);
  });

  it('does nothing without a pointer, with a pointer to a missing CLI, or with a corrupt file', () => {
    const env = setup();
    const file = path.join(env.home, '.cursor', 'mcp.json');
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, '{ not json agent-control-center');
    expect(repairUserMcp({ home: env.home, accHome: env.accHome })).toEqual([]);
    expect(readFileSync(file, 'utf8')).toBe('{ not json agent-control-center');
    writeFileSync(path.join(env.accHome, 'bin', 'acc-cli.json'), JSON.stringify({ node: env.node, bin: '/gone/acc.js' }));
    writeJson(file, { mcpServers: { 'agent-control-center': stale } });
    expect(repairUserMcp({ home: env.home, accHome: env.accHome })).toEqual([]);
    expect(repairUserMcp({ home: env.home, accHome: path.join(env.root, 'no-such-acc-home') })).toEqual([]);
  });
});

describe('mcpRepairNote', () => {
  it('repairs only at session start and returns one line', () => {
    const env = setup();
    const file = path.join(env.home, '.cursor', 'mcp.json');
    writeJson(file, { mcpServers: { 'agent-control-center': stale } });
    const previous = process.env.HOME;
    const previousProfile = process.env.USERPROFILE;
    process.env.HOME = env.home;
    process.env.USERPROFILE = env.home;
    try {
      expect(mcpRepairNote('cursor', 'postToolUse', env.accHome)).toBe('');
      expect(readJson(file).mcpServers['agent-control-center']?.command).toBe(stale.command);
      const note = mcpRepairNote('cursor', 'sessionStart', env.accHome);
      expect(note.split('\n')).toHaveLength(1);
      expect(note).toContain('~/.cursor/mcp.json');
      expect(mcpRepairNote('cursor', 'sessionStart', env.accHome)).toBe('');
    } finally {
      if (previous === undefined) delete process.env.HOME;
      else process.env.HOME = previous;
      if (previousProfile === undefined) delete process.env.USERPROFILE;
      else process.env.USERPROFILE = previousProfile;
    }
    expect(readFileSync(path.join(env.accHome, 'mcp-repair.log'), 'utf8')).toContain('repaired .cursor/mcp.json');
  });

  it('prints the note on stdout only for Claude Code and Codex session start', () => {
    expect(mcpNoteStdout('claude-code', 'SessionStart', 'note')).toBe('note\n');
    expect(mcpNoteStdout('codex', 'SessionStart', 'note')).toBe('note\n');
    expect(mcpNoteStdout('codex', 'Stop', 'note')).toBe('');
    expect(mcpNoteStdout('kiro', 'agentSpawn', 'note')).toBe('');
    expect(mcpNoteStdout('claude-code', 'SessionStart', '')).toBe('');
  });
});

describe('acc-hook bundle', () => {
  it('repairs the entry at session start and prints one line in the format of each tool', () => {
    const env = setup();
    const shim = path.join(env.root, 'acc-hook.mjs');
    writeFileSync(shim, bundleHook());
    const file = path.join(env.home, '.cursor', 'mcp.json');
    const run = (args: string[]): string => {
      const result = spawnSync(process.execPath, [shim, ...args], {
        input: '{}',
        env: { ...process.env, HOME: env.home, USERPROFILE: env.home, ACC_HOME: env.accHome },
        encoding: 'utf8',
        timeout: 15000,
      });
      expect(result.status).toBe(0);
      return result.stdout;
    };
    writeJson(file, { mcpServers: { 'agent-control-center': stale } });
    const before = readFileSync(file);
    const cursor = run(['cursor', 'sessionStart']);
    expect(JSON.parse(cursor) as { additional_context: string }).toMatchObject({
      additional_context: expect.stringContaining('ACC repaired its MCP entry') as unknown,
    });
    expect(readJson(file).mcpServers['agent-control-center']?.command).toBe(env.node);
    const rows = listConfigBackups(env.accHome, file);
    expect(rows).toEqual([expect.objectContaining({ path: file, by: 'hook repair', reason: 'user-mcp' })]);
    expect(readConfigBackup(env.accHome, rows[0]!)).toEqual(before);
    // Happy path: nothing printed beyond the tool's default output.
    expect(run(['cursor', 'sessionStart'])).toBe('{}\n');
    writeJson(file, { mcpServers: { 'agent-control-center': stale } });
    expect(run(['kiro', 'agentSpawn']).trim().split('\n')).toHaveLength(1);
    writeJson(file, { mcpServers: { 'agent-control-center': stale } });
    expect(run(['claude-code', 'SessionStart'])).toContain('ACC repaired its MCP entry');
    // A tool call is not a session start, so the entry stays as it is.
    writeJson(file, { mcpServers: { 'agent-control-center': stale } });
    run(['cursor', 'postToolUse']);
    expect(readJson(file).mcpServers['agent-control-center']?.command).toBe(stale.command);
    expect(listConfigBackups(env.accHome, file)).toEqual(rows);
  });
});
