import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadRoleOverrides, rolesFilePath } from '@acc/core';
import { agentCommand } from './agent-command.js';
import { scaffoldAgent } from './commands.js';
import { initAcc } from './engine.js';
import { run } from '../index.js';

const previousHome = process.env.ACC_HOME;
const repoRoot = process.cwd();
let accRoot: string;
let home: string;
let repo: string;

beforeAll(() => {
  accRoot = mkdtempSync(path.join(tmpdir(), 'acc-agentcmd-root-'));
  cpSync(path.join(repoRoot, 'registry'), path.join(accRoot, 'registry'), { recursive: true });
  const config = readFileSync(path.join(repoRoot, 'acc.config.yaml'), 'utf8').replace(
    'id: claude-code, use: builtin:claude-code, enabled: false',
    'id: claude-code, use: builtin:claude-code, enabled: true'
  );
  writeFileSync(path.join(accRoot, 'acc.config.yaml'), config);
});
afterAll(() => rmSync(accRoot, { recursive: true, force: true }));

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'acc-agentcmd-home-'));
  repo = mkdtempSync(path.join(tmpdir(), 'acc-agentcmd-repo-'));
  process.env.ACC_HOME = home;
  process.env.ACC_ROOT = accRoot;
  execFileSync('git', ['init', '-q'], { cwd: repo });
  initAcc(repoRoot);
  // Every write of these tests goes to the temp ACC_HOME, never to ~/.acc.
  expect(rolesFilePath().startsWith(home)).toBe(true);
});
afterEach(() => {
  delete process.env.ACC_ROOT;
  if (previousHome === undefined) delete process.env.ACC_HOME;
  else process.env.ACC_HOME = previousHome;
  rmSync(home, { recursive: true, force: true });
  rmSync(repo, { recursive: true, force: true });
});

const cmd = (...args: string[]) => agentCommand(args, { cwd: repo });

describe('acc agent list and show', () => {
  it('lists the registry roles with the model each tool gets', async () => {
    const out = await cmd('list');
    expect(out.code).toBe(0);
    const lines = out.stdout.trimEnd().split('\n');
    expect(lines[0]).toMatch(/^NAME\s+TYPE\s+POSITION\s+MODEL\s+EFFORT\s+READ-ONLY\s+ENABLED\s+CLAUDE-CODE\s+KIRO$/);
    expect(lines.slice(1).map((line) => line.split(/\s+/)[0])).toEqual([
      'advisor',
      'chief',
      'code-reviewer',
      'debugger',
      'director',
      'explore',
      'explorer',
      'frontend-architect',
      'planner',
      'researcher',
      'reviewer',
      'security-auditor',
      'specialist',
      'test-engineer',
      'verifier',
      'worker',
    ]);
    expect(lines.find((line) => line.startsWith('worker'))).toMatch(/balanced\s+medium\s+false\s+true\s+sonnet\/medium\s+claude-sonnet-5\.5\/medium/);
    expect(lines.find((line) => line.startsWith('code-reviewer'))).toMatch(/\sfalse\s/);
  });

  it('prints JSON and marks a field changed in the machine layer', async () => {
    await cmd('set', 'worker', '--effort', 'high');
    const parsed = JSON.parse((await cmd('list', '--json')).stdout) as { roles: { name: string; effort: string; sources: Record<string, string> }[] };
    const worker = parsed.roles.find((role) => role.name === 'worker');
    expect(worker).toMatchObject({ effort: 'high' });
    expect(worker?.sources.effort).toBe('machine');
    expect((await cmd('list')).stdout).toContain('high [machine]');
  });

  it('exits 1 and reports a roles.yaml that is invalid, still listing the registry roles', async () => {
    writeFileSync(rolesFilePath(), 'schemaVersion: 1\nroles:\n  worker: { effort: turbo }\n');
    const out = await cmd('list');
    expect(out.code).toBe(1);
    expect(out.stderr).toContain('roles.worker.effort');
    expect(out.stdout).toContain('worker');
    expect((await cmd('set', 'worker', '--effort', 'low')).code).toBe(1);
  });

  it('shows one role per tool with flags and warnings', async () => {
    const out = await cmd('show', 'planner', '--tool', 'kiro');
    expect(out.code).toBe(0);
    expect(out.stdout).toContain('planner (planner)');
    expect(out.stdout).toContain('model: strong (default)');
    expect(out.stdout).toContain('--model claude-opus-5.5 --effort high');
    expect(out.stdout).toContain('warning read-only-not-enforced');
    expect(out.stdout).not.toContain('claude-code:');
    const json = JSON.parse((await cmd('show', 'planner', '--json')).stdout) as { role: { name: string }; tools: { tool: string }[] };
    expect(json.role.name).toBe('planner');
    expect(json.tools.map((item) => item.tool)).toEqual(['claude-code', 'kiro', 'codex', 'cursor']);
  });

  it('fails on an unknown role or tool', async () => {
    expect((await cmd('show', 'nobody')).code).toBe(1);
    expect((await cmd('show', 'planner', '--tool', 'vim')).stderr).toContain('Unknown tool vim');
    expect((await cmd('show')).code).toBe(1);
  });
});

describe('acc agent flags', () => {
  it('prints the spec examples and sends warnings to stderr', async () => {
    const claude = await cmd('flags', 'worker', '--tool', 'claude-code');
    expect(claude).toMatchObject({ stdout: '--model sonnet --effort medium --advisor opus\n', stderr: '', code: 0 });
    const kiro = await cmd('flags', 'worker', '--tool', 'kiro');
    expect(kiro.stdout).toBe('--model claude-sonnet-5.5 --effort medium\n');
    expect(kiro.stderr).toContain('warning advisor-unsupported');
    const codex = await cmd('flags', 'researcher', '--tool', 'codex', '--shell', 'posix');
    expect(codex.stdout).toBe(`-s read-only -c 'model_reasoning_effort="medium"'\n`);
    expect(codex.stderr).toContain('warning tier-unmapped');
    expect((await cmd('flags', 'researcher', '--tool', 'codex', '--shell', 'powershell')).stdout).toBe(`-s read-only -c 'model_reasoning_effort="medium"'\n`);
    expect((await cmd('flags', 'researcher', '--tool', 'codex', '--shell', 'cmd')).stdout).toBe('-s read-only -c "model_reasoning_effort=\\"medium\\""\n');
  });

  it('lets --model and --effort beat every stored layer', async () => {
    await cmd('set', 'worker', '--model', 'strong');
    expect((await cmd('flags', 'worker', '--tool', 'kiro', '--model', 'gpt-5.6-sol', '--effort', 'max')).stdout).toBe('--model gpt-5.6-sol --effort max\n');
    expect((await cmd('flags', 'worker', '--tool', 'kiro')).stdout).toBe('--model claude-opus-5.5 --effort medium\n');
  });

  it('prints the LaunchFlags object with --json and rejects bad input with exit code 1', async () => {
    const json = JSON.parse((await cmd('flags', 'explorer', '--tool', 'claude-code', '--json')).stdout) as { argv: string[]; effective: { readOnly: string } };
    expect(json.argv).toEqual(['--model', 'haiku', '--effort', 'low', '--tools', 'Read,Grep,Glob']);
    expect(json.effective.readOnly).toBe('enforced');
    expect((await cmd('flags', 'explorer')).code).toBe(1);
    expect((await cmd('flags', 'explorer', '--tool', 'acp')).code).toBe(1);
    expect((await cmd('flags', 'explorer', '--tool', 'kiro', '--model', 'a b')).code).toBe(1);
    expect((await cmd('flags', 'explorer', '--tool', 'kiro', '--shell', 'fish')).code).toBe(1);
  });

  it('warns about an environment variable that overrides the effort', async () => {
    const previous = process.env.CLAUDE_CODE_EFFORT_LEVEL;
    process.env.CLAUDE_CODE_EFFORT_LEVEL = 'max';
    try {
      expect((await cmd('flags', 'worker', '--tool', 'claude-code')).stderr).toContain('warning env-effort-override');
    } finally {
      if (previous === undefined) delete process.env.CLAUDE_CODE_EFFORT_LEVEL;
      else process.env.CLAUDE_CODE_EFFORT_LEVEL = previous;
    }
  });
});

describe('acc agent set and unset', () => {
  it('sets machine, workspace and per-tool fields, keeping comments', async () => {
    writeFileSync(rolesFilePath(), 'schemaVersion: 1\n# keep me\n');
    expect((await cmd('set', 'worker', '--model', 'strong', '--effort', 'high', '--no-advisor')).stdout).toContain('set worker.model = strong (machine)');
    await cmd('set', 'worker', '--effort', 'low', '--workspace', 'shop');
    await cmd('set', 'worker', '--model', 'claude-haiku-5.5', '--tool', 'kiro');
    await cmd('set', 'explorer', '--no-read-only');
    expect(readFileSync(rolesFilePath(), 'utf8')).toContain('# keep me');
    const data = loadRoleOverrides().data;
    expect(data?.roles?.worker).toMatchObject({ model: 'strong', effort: 'high', advisorModel: 'none', overrides: { kiro: { model: 'claude-haiku-5.5' } } });
    expect(data?.workspaces?.shop?.roles?.worker).toEqual({ effort: 'low' });
    expect(data?.roles?.explorer).toEqual({ readOnly: false });
  });

  it('refuses invalid values and leaves the file as it was', async () => {
    await cmd('set', 'worker', '--effort', 'high');
    const before = readFileSync(rolesFilePath(), 'utf8');
    for (const args of [
      ['worker', '--effort', 'turbo'],
      ['worker', '--model', 'a;b'],
      ['nobody', '--effort', 'low'],
      ['worker'],
      ['worker', '--tool', 'vim', '--effort', 'low'],
    ]) {
      const out = await cmd('set', ...args);
      expect(out.code, args.join(' ')).toBe(1);
    }
    expect((await cmd('set', 'reviewer', '--read-only', '--tool', 'claude-code')).code).toBe(0);
    expect(readFileSync(rolesFilePath(), 'utf8')).toContain('effort: high');
    // A role that cannot resolve is refused: readOnly on a role whose registry tools include edit.
    expect(readFileSync(rolesFilePath(), 'utf8').startsWith(before.trimEnd())).toBe(true);
  });

  it('unsets named fields, or the whole entry of a layer', async () => {
    await cmd('set', 'worker', '--model', 'strong', '--effort', 'high');
    await cmd('set', 'worker', '--effort', 'low', '--workspace', 'shop');
    expect((await cmd('unset', 'worker', 'effort')).stdout).toContain('unset worker effort (machine)');
    expect(loadRoleOverrides().data?.roles?.worker).toEqual({ model: 'strong' });
    await cmd('unset', 'worker', '--workspace', 'shop');
    expect(loadRoleOverrides().data?.workspaces).toBeUndefined();
    await cmd('set', 'worker', '--advisor', 'strong');
    await cmd('unset', 'worker', 'advisor', 'model');
    expect(loadRoleOverrides().data?.roles).toBeUndefined();
    expect((await cmd('unset', 'worker', 'effort')).stdout).toContain('unchanged');
  });
});

describe('acc agent export', () => {
  it('prints one rendered file, or every role with headers', async () => {
    const one = await cmd('export', 'planner', '--tool', 'claude-code');
    expect(one.stdout.startsWith('---\n# Managed by agent-control-center (agent planner)')).toBe(true);
    const all = await cmd('export', '--all', '--tool', 'claude-code');
    expect(all.stdout).toContain('==> planner.md <==');
    expect((await cmd('export', 'planner')).code).toBe(1);
    expect((await cmd('export', '--tool', 'claude-code')).code).toBe(1);
  });

  it('writes files with --out, updates marker files only and never touches a file of the user', async () => {
    const out = path.join(repo, 'agents-out');
    mkdirSync(out);
    writeFileSync(path.join(out, 'planner.md'), 'mine\n');
    const first = await cmd('export', '--all', '--tool', 'claude-code', '--out', out);
    expect(first.stdout).toContain('kept-unmanaged');
    expect(readFileSync(path.join(out, 'planner.md'), 'utf8')).toBe('mine\n');
    expect(readdirSync(out).sort()).toEqual([
      'advisor.md',
      'chief.md',
      'director.md',
      'explore.md',
      'explorer.md',
      'planner.md',
      'researcher.md',
      'reviewer.md',
      'specialist.md',
      'verifier.md',
      'worker.md',
    ]);
    expect((await cmd('export', 'worker', '--tool', 'claude-code', '--out', out)).stdout).toContain('unchanged');
    await cmd('set', 'worker', '--effort', 'high');
    expect((await cmd('export', 'worker', '--tool', 'claude-code', '--out', out)).stdout).toContain('written');
    expect(readFileSync(path.join(out, 'worker.md'), 'utf8')).toContain('effort: high');
    const dry = await cmd('export', 'explorer', '--tool', 'claude-code', '--out', path.join(repo, 'fresh'), '--dry-run');
    expect(dry.stdout).toContain('would-write');
    expect(existsSync(path.join(repo, 'fresh'))).toBe(false);
  });

  it('refuses a symlinked target file', async () => {
    const out = path.join(repo, 'agents-out');
    mkdirSync(out);
    const target = path.join(repo, 'elsewhere.md');
    writeFileSync(target, 'precious\n');
    try {
      symlinkSync(target, path.join(out, 'worker.md'));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EPERM') return;
      throw error;
    }
    expect((await cmd('export', 'worker', '--tool', 'claude-code', '--out', out)).stdout).toContain('kept-unmanaged');
    expect(readFileSync(target, 'utf8')).toBe('precious\n');
  });
});

describe('acc agent enable, disable and sync', () => {
  const id = (): string => path.basename(repo);

  it('enable --no-sync only edits roles.yaml, and sync then writes the agent files', async () => {
    const enabled = await cmd('enable', '--no-sync', '--only', 'planner,worker');
    expect(enabled.stdout).toBe(`enabled claude-code agent export for ${id()}\n`);
    expect(loadRoleOverrides().data?.workspaces?.[id()]).toEqual({ export: { 'claude-code': true }, only: ['planner', 'worker'] });
    expect(existsSync(path.join(repo, '.claude'))).toBe(false);
    const synced = await cmd('sync', repo);
    expect(synced.stdout).toContain('(2 agent files)');
    expect(synced.stdout).toContain('managed .claude/agents/planner.md');
    expect(readdirSync(path.join(repo, '.claude', 'agents')).sort()).toEqual(['planner.md', 'worker.md']);
  });

  it('enable syncs by default and disable removes the intact files', async () => {
    const enabled = await cmd('enable');
    expect(enabled.stdout).toContain('(11 agent files)');
    expect(existsSync(path.join(repo, '.claude', 'agents', 'planner.md'))).toBe(true);
    const disabled = await cmd('disable');
    expect(disabled.stdout).toContain('remove .claude/agents/planner.md');
    expect(existsSync(path.join(repo, '.claude', 'agents', 'planner.md'))).toBe(false);
    expect(loadRoleOverrides().data?.workspaces?.[id()]?.export).toEqual({ 'claude-code': false });
  });

  it('sync --dry-run writes nothing and --force-agents is accepted', async () => {
    await cmd('enable', '--no-sync');
    const dry = await cmd('sync', repo, '--dry-run');
    expect(dry.stdout).toContain('dry-run');
    expect(existsSync(path.join(repo, '.claude'))).toBe(false);
    expect((await cmd('sync', repo, '--force-agents')).code).toBe(0);
  });

  it('rejects an unknown role in --only, another tool, and leaves roles.yaml alone', async () => {
    expect((await cmd('enable', '--only', 'ghost', '--no-sync')).code).toBe(1);
    expect((await cmd('enable', '--tool', 'kiro', '--no-sync')).code).toBe(1);
    expect(existsSync(rolesFilePath())).toBe(false);
  });

  it('prints usage for an unknown subcommand', async () => {
    const out = await cmd('frobnicate');
    expect(out.code).toBe(1);
    expect(out.stderr).toContain('acc agent list');
  });
});

describe('acc agent new --role', () => {
  it('keeps the plain scaffold and prefills a role type from its defaults', () => {
    writeFileSync(path.join(accRoot, 'registry', 'agents', '.keep'), '');
    const plain = scaffoldAgent(accRoot, 'plain-one');
    expect(readFileSync(path.join(accRoot, plain), 'utf8')).toBe(
      '---\nname: plain-one\ndescription: Scaffolded agent.\ntools: [read]\n---\nDescribe plain-one.\n'
    );
    const worker = scaffoldAgent(accRoot, 'role-worker', 'worker');
    expect(readFileSync(path.join(accRoot, worker), 'utf8')).toContain(
      'roleType: worker\nmodel: balanced\neffort: medium\nreadOnly: false\ntools: []\nadvisorModel: strong'
    );
    const explorer = scaffoldAgent(accRoot, 'role-explorer', 'explorer');
    expect(readFileSync(path.join(accRoot, explorer), 'utf8')).toContain(
      'roleType: explorer\nmodel: fast\neffort: low\nreadOnly: true\ntools: [read, grep, glob]'
    );
    expect(() => scaffoldAgent(accRoot, 'role-bad', 'boss')).toThrow('Unknown role type boss');
    for (const name of ['plain-one', 'role-worker', 'role-explorer']) rmSync(path.join(accRoot, 'registry', 'agents', `${name}.md`), { force: true });
  });
});

describe('acc agent through the CLI entry point', () => {
  it('prints usage and exit code 1 for an unknown subcommand', async () => {
    const stderr: string[] = [];
    const original = process.stderr.write.bind(process.stderr);
    const previousCode = process.exitCode;
    process.stderr.write = ((chunk: string | Uint8Array) => {
      stderr.push(String(chunk));
      return true;
    }) as typeof process.stderr.write;
    try {
      await run(['agent', 'bogus']);
      expect(process.exitCode).toBe(1);
    } finally {
      process.stderr.write = original;
      process.exitCode = previousCode;
    }
    expect(stderr.join('')).toContain('acc agent flags');
  });
});
