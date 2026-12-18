import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { sameLinkTarget } from '@acc/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadTools, type ToolDef } from '@acc/core';
import { closeDatabase, openDatabase, readWorkspaceTools } from '@acc/db';
import { accHome, initAcc, syncRepo } from './engine.js';
import { doctorToolLines, installTool, type Runner } from './tools.js';

/** Windows reports backslashes and absolute junction targets, so a link is compared by where it points. */
function linkPointsTo(file: string, target: string): boolean {
  return sameLinkTarget(file, readlinkSync(file), target);
}

const cwd = process.cwd();
const previous = process.env.ACC_HOME;
let repo: string;

interface Call {
  command: string;
  args: string[];
  cwd?: string;
  env?: Record<string, string>;
}

/** A runner that plays npm, codegraph and uv without touching the network. */
function fakeRunner(calls: Call[], options: { npmFails?: boolean; uv?: boolean } = {}): Runner {
  let uv = options.uv ?? false;
  return (command, args, opts) => {
    calls.push({ command, args, ...(opts?.cwd ? { cwd: opts.cwd } : {}), ...(opts?.env ? { env: opts.env } : {}) });
    if (command === 'npm') {
      if (options.npmFails) return { status: 1, stdout: '', stderr: 'npm ERR! offline' };
      const prefix = args[args.indexOf('--prefix') + 1] as string;
      mkdirSync(path.join(prefix, 'node_modules/.bin'), { recursive: true });
      writeFileSync(path.join(prefix, 'node_modules/.bin/codegraph'), '#!/bin/sh\n');
      return { status: 0, stdout: '', stderr: '' };
    }
    if (command.endsWith('codegraph') && args[0] === '--version')
      return path.isAbsolute(command) && existsSync(command) ? { status: 0, stdout: '1.1.0\n', stderr: '' } : { status: 127, stdout: '', stderr: 'not found' };
    if (command.endsWith('codegraph') && args[0] === 'init') {
      // The index lands in .codegraph, which is a link into .acc/codegraph.
      writeFileSync(path.join(opts?.cwd ?? '.', '.codegraph', 'codegraph.db'), 'index');
      return { status: 0, stdout: '', stderr: '' };
    }
    if (command === 'sh') {
      uv = true;
      return { status: 0, stdout: '', stderr: '' };
    }
    if (command.endsWith('uv') && args[0] === '--version')
      return uv ? { status: 0, stdout: 'uv 0.9.0\n', stderr: '' } : { status: 127, stdout: '', stderr: 'not found' };
    if (command === 'uv' || command.endsWith('/uv')) return { status: 0, stdout: '', stderr: '' };
    if (command.endsWith('specify') && args[0] === '--version')
      return uv ? { status: 0, stdout: 'specify 1.4.6\n', stderr: '' } : { status: 127, stdout: '', stderr: '' };
    return { status: 1, stdout: '', stderr: 'unexpected' };
  };
}

beforeEach(() => {
  process.env.ACC_HOME = mkdtempSync(path.join(tmpdir(), 'acc-home-'));
  repo = mkdtempSync(path.join(tmpdir(), 'acc-repo-'));
  execFileSync('git', ['init', '-q'], { cwd: repo });
  initAcc(cwd);
});

afterEach(() => {
  if (previous === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = previous;
});

const mcp = (file: string): Record<string, { command?: string; args?: string[]; url?: string; env?: Record<string, string> }> =>
  (
    JSON.parse(readFileSync(path.join(repo, file), 'utf8')) as {
      mcpServers: Record<string, { command?: string; args?: string[]; env?: Record<string, string> }>;
    }
  ).mcpServers;

describe('tools in sync', () => {
  it('installs the default tools of a new workspace and wires them in', async () => {
    const calls: Call[] = [];
    const result = await syncRepo(repo, { accRoot: cwd, skipTools: false, run: fakeRunner(calls) });
    expect(result.tools?.map((tool) => [tool.id, tool.enabled])).toEqual([
      ['archify', true],
      ['codegraph', true],
      ['figma', false],
      ['shadcn', false],
      ['speckit', false],
    ]);
    const npm = calls.find((call) => call.command === 'npm');
    expect(npm?.args).toContain('@colbymchenry/codegraph@1.1.0');
    expect(npm?.args).toContain('--ignore-scripts');
    expect(npm?.env).toMatchObject({ CODEGRAPH_TELEMETRY: '0', DO_NOT_TRACK: '1' });
    // MCP entry: the install ACC made, with the privacy flag.
    const entry = mcp('.cursor/mcp.json').codegraph;
    expect(entry?.command).toBe(path.join(accHome(), 'tools/codegraph/node_modules/.bin/codegraph'));
    // `serve` of CodeGraph 1.1.0 rejects --no-telemetry, so the switches travel as the entry's env.
    expect(entry?.args).toEqual(['serve', '--mcp']);
    expect(entry?.env).toEqual({ CODEGRAPH_TELEMETRY: '0', DO_NOT_TRACK: '1' });
    expect(mcp('.kiro/settings/mcp.json').codegraph?.env).toEqual({ CODEGRAPH_TELEMETRY: '0', DO_NOT_TRACK: '1' });
    // Data and index: .codegraph -> .acc/codegraph, indexed through the link.
    expect(linkPointsTo(path.join(repo, '.codegraph'), '.acc/codegraph')).toBe(true);
    expect(readFileSync(path.join(repo, '.acc/codegraph/codegraph.db'), 'utf8')).toBe('index');
    expect(calls.find((call) => call.args[0] === 'init')?.env).toMatchObject({ CODEGRAPH_TELEMETRY: '0' });
    // Archify: a skill folder linked from .acc/skills, which every tool folder points at.
    expect(linkPointsTo(path.join(repo, '.acc/skills/archify'), path.join(accHome(), 'tools/archify/skills/archify'))).toBe(true);
    expect(existsSync(path.join(repo, '.kiro/skills/archify/SKILL.md'))).toBe(true);
    expect(linkPointsTo(path.join(repo, '.agents/skills'), '../.acc/skills')).toBe(true);
    // The choice is stored; a second sync installs nothing and changes nothing.
    const db = openDatabase(path.join(accHome(), 'acc.db'));
    const stored = readWorkspaceTools(db, path.basename(repo));
    closeDatabase(db);
    expect(stored).toEqual({ archify: true, codegraph: true, figma: false, shadcn: false, speckit: false });
    const again: Call[] = [];
    const second = await syncRepo(repo, { accRoot: cwd, skipTools: false, run: fakeRunner(again) });
    expect(again.filter((call) => call.command === 'npm' || call.args[0] === 'init')).toEqual([]);
    expect(second.files.filter((file) => !['managed', 'tracked-skipped'].includes(file.status))).toEqual([]);
    expect(readFileSync(path.join(repo, '.git/info/exclude'), 'utf8')).toContain('.codegraph');
  });

  it("a target that is switched off loses ACC and tool MCP entries, and keeps the owner's", async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'acc-root-'));
    cpSync(path.join(cwd, 'registry'), path.join(root, 'registry'), { recursive: true });
    const config = readFileSync(path.join(cwd, 'acc.config.yaml'), 'utf8');
    writeFileSync(path.join(root, 'acc.config.yaml'), config);
    await syncRepo(repo, { accRoot: root, skipTools: false, run: fakeRunner([]) });
    expect(mcp('.kiro/settings/mcp.json').codegraph).toBeDefined();
    writeFileSync(
      path.join(repo, '.kiro/settings/mcp.json'),
      `${JSON.stringify({ mcpServers: { ...mcp('.kiro/settings/mcp.json'), mine: { command: 'x' } } })}\n`
    );
    writeFileSync(
      path.join(root, 'acc.config.yaml'),
      config.replace('{ id: kiro, use: builtin:kiro, enabled: true }', '{ id: kiro, use: builtin:kiro, enabled: false }')
    );
    await syncRepo(repo, { accRoot: root, skipTools: false, run: fakeRunner([]) });
    expect(Object.keys(mcp('.kiro/settings/mcp.json'))).toEqual(['mine']);
    // Cursor is still on and keeps both entries.
    expect(mcp('.cursor/mcp.json').codegraph).toBeDefined();
    expect(mcp('.cursor/mcp.json')['agent-control-center']).toBeDefined();
    // The pointers of the tool layer that Cursor still needs stay, and a second sync is quiet.
    expect(linkPointsTo(path.join(repo, '.agents/skills'), '../.acc/skills')).toBe(true);
    const again = await syncRepo(repo, { accRoot: root, skipTools: false, run: fakeRunner([]) });
    expect(again.files.filter((file) => file.status === 'remove' || file.status === 'clean')).toEqual([]);
  });

  it('turning a tool off removes its entry and links, and keeps the data until it is purged', async () => {
    await syncRepo(repo, { accRoot: cwd, skipTools: false, run: fakeRunner([]) });
    writeFileSync(path.join(repo, '.cursor/mcp.json'), `${JSON.stringify({ mcpServers: { ...mcp('.cursor/mcp.json'), mine: { command: 'x' } } })}\n`);
    const off = await syncRepo(repo, { accRoot: cwd, skipTools: false, tools: ['archify'], run: fakeRunner([]) });
    expect(off.tools?.find((tool) => tool.id === 'codegraph')?.enabled).toBe(false);
    expect(mcp('.cursor/mcp.json').codegraph).toBeUndefined();
    expect(mcp('.cursor/mcp.json').mine).toEqual({ command: 'x' });
    expect(mcp('.kiro/settings/mcp.json').codegraph).toBeUndefined();
    expect(() => lstatSync(path.join(repo, '.codegraph'))).toThrow();
    expect(existsSync(path.join(repo, '.acc/codegraph/codegraph.db'))).toBe(true);
    // Archify stays.
    expect(existsSync(path.join(repo, '.kiro/skills/archify/SKILL.md'))).toBe(true);

    await syncRepo(repo, { accRoot: cwd, skipTools: false, tools: ['archify'], purgeToolData: ['codegraph'], run: fakeRunner([]) });
    expect(existsSync(path.join(repo, '.acc/codegraph'))).toBe(false);
    // Archify off: its skill link and the tool folders' links go too.
    await syncRepo(repo, { accRoot: cwd, skipTools: false, tools: [], run: fakeRunner([]) });
    expect(() => lstatSync(path.join(repo, '.acc/skills/archify'))).toThrow();
    expect(() => lstatSync(path.join(repo, '.kiro/skills'))).toThrow();
  });

  it('keeps an MCP server of the owner with the same name, and adopts an existing .codegraph folder', async () => {
    mkdirSync(path.join(repo, '.cursor'), { recursive: true });
    writeFileSync(path.join(repo, '.cursor/mcp.json'), `${JSON.stringify({ mcpServers: { codegraph: { command: 'mine', args: ['own'] } } })}\n`);
    mkdirSync(path.join(repo, '.codegraph'));
    writeFileSync(path.join(repo, '.codegraph/old.db'), 'old index');
    await syncRepo(repo, { accRoot: cwd, skipTools: false, run: fakeRunner([]) });
    expect(linkPointsTo(path.join(repo, '.codegraph'), '.acc/codegraph')).toBe(true);
    expect(readFileSync(path.join(repo, '.acc/codegraph/old.db'), 'utf8')).toBe('old index');
    await syncRepo(repo, { accRoot: cwd, skipTools: false, tools: [], run: fakeRunner([]) });
    // ACC's write replaced the owner's key on the way in (merge), so after off it is gone only if it was ACC's entry.
    expect(mcp('.cursor/mcp.json').codegraph).toBeUndefined();
  });

  it('does not wire in a tool that failed to install, and leaves old workspaces alone', async () => {
    const failed = await syncRepo(repo, { accRoot: cwd, skipTools: false, run: fakeRunner([], { npmFails: true }) });
    expect(failed.tools?.find((tool) => tool.id === 'codegraph')?.install?.status).toBe('failed');
    expect(mcp('.cursor/mcp.json').codegraph).toBeUndefined();

    // A workspace registered before the hub, with no stored choice: the tool layer does nothing.
    const old = mkdtempSync(path.join(tmpdir(), 'acc-old-'));
    execFileSync('git', ['init', '-q'], { cwd: old });
    await syncRepo(old, { accRoot: cwd });
    const calls: Call[] = [];
    const result = await syncRepo(old, { accRoot: cwd, skipTools: false, run: fakeRunner(calls) });
    expect(result.tools).toBeUndefined();
    expect(calls).toEqual([]);
  });
});

describe('MCP entries with env and url', () => {
  it('Codex gets an env table and a url entry; the JSON targets get env', async () => {
    const { renderCodexMcp } = await import('@acc/adapters-codex');
    const { renderCursorMcp } = await import('@acc/adapters-cursor');
    const servers = [
      { id: 'codegraph', command: '/x/codegraph', args: ['serve', '--mcp'], env: { CODEGRAPH_TELEMETRY: '0' } },
      { id: 'figma', url: 'https://mcp.figma.com/mcp' },
    ];
    const toml = renderCodexMcp(servers)[0]?.content ?? '';
    expect(toml).toContain('[mcp_servers.codegraph.env]\nCODEGRAPH_TELEMETRY = "0"');
    expect(toml).toContain('[mcp_servers.figma]\nurl = "https://mcp.figma.com/mcp"');
    expect(JSON.parse(renderCursorMcp(servers)[0]?.content ?? '{}').codegraph.env).toEqual({ CODEGRAPH_TELEMETRY: '0' });
    expect(JSON.parse(renderCursorMcp(servers)[0]?.content ?? '{}').figma.url).toBe('https://mcp.figma.com/mcp');
  });
});

describe('installTool', () => {
  const speckit = (): ToolDef => loadTools(cwd).find((tool) => tool.id === 'speckit') as ToolDef;

  it('never installs uv: a missing uv skips Spec Kit and says how to install it', async () => {
    const home = accHome();
    const calls: Call[] = [];
    const result = await installTool(speckit(), { home, root: cwd, run: fakeRunner(calls) });
    expect(result.status).toBe('skipped');
    expect(result.message).toContain('brew install uv');
    expect(result.message).toContain('https://docs.astral.sh/uv/');
    expect(calls.some((call) => call.command === 'sh' || call.command === 'curl')).toBe(false);
    expect(calls.some((call) => call.args[0] === 'tool')).toBe(false);
  });

  it('reports missing and wrong-version tools for acc doctor', () => {
    const tools = loadTools(cwd);
    const wanted = new Set(['codegraph', 'archify']);
    const lines = doctorToolLines(tools, wanted, accHome(), cwd, fakeRunner([]));
    expect(lines.find((line) => line.includes('codegraph'))).toContain('warn tool codegraph: not installed');
    expect(lines.find((line) => line.includes('archify'))).toContain('warn tool archify: not installed');
    const wrong: Runner = (command, args) => (args[0] === '--version' ? { status: 0, stdout: '1.6.7\n', stderr: '' } : { status: 1, stdout: '', stderr: '' });
    expect(doctorToolLines(tools, new Set(['codegraph']), accHome(), cwd, wrong)[0]).toContain('1.6.7 is installed, 1.1.0 is pinned');
    expect(doctorToolLines(tools, new Set(), accHome(), cwd, wrong)).toEqual(['ok tools: none enabled in a workspace']);
  });
});
