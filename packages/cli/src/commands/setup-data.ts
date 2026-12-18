import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { loadConfig, loadProfiles, loadRegistry } from '@acc/core';
import { closeDatabase, openDatabase, readDashboardSnapshot } from '@acc/db';
import type { LocalMachineFacts, MachinesReport, OnboardingInitResult, OnboardingReport, OnboardingToolRow } from '@acc/server/setup';
import { accHome, initAcc, resolveAccRoot } from './engine.js';
import { tildify } from './privacy-data.js';
import { chooseTargets, detectInstalledTools } from './tool-detect.js';
import { readMachineFacts } from './system-data.js';

/*
 * Settings > Machines and Settings > Onboarding for the local server (GET /api/v1/machines, GET /api/v1/onboarding,
 * POST /api/v1/onboarding/init). Mirrors apps/web/src/lib/server/system.ts `readOnboardingData` and the machine part of
 * monitor.ts. Per-machine runs and drift come from GET /api/v1/workspaces, so they are not repeated here.
 */

/** The tools the Tools step looks for. `bin` is the executable name searched on PATH. */
export interface ToolSpec {
  key: string;
  name: string;
  bin: string;
  note: string;
}

export function toolSpecs(platform: string = process.platform): ToolSpec[] {
  return [
    { key: 'cursor', name: 'Cursor', bin: 'cursor', note: 'adapter: cursor' },
    { key: 'kiro', name: 'Kiro', bin: 'kiro', note: 'adapter: kiro' },
    { key: 'claude-code', name: 'Claude Code', bin: 'claude', note: 'adapter: claude-code (off by default)' },
    { key: 'codex', name: 'Codex', bin: 'codex', note: 'adapter: codex (off by default)' },
    { key: 'hermes', name: 'Hermes Agent', bin: 'hermes', note: 'adapter: hermes (off by default)' },
    { key: 'python', name: 'python', bin: platform === 'win32' ? 'python' : 'python3', note: 'needed by Spec Kit' },
    { key: 'uv', name: 'uv', bin: 'uv', note: 'installs specify' },
    { key: 'specify', name: 'specify', bin: 'specify', note: 'Spec Kit CLI. Install from the Spec Kit page' },
  ];
}

/** First `1.2` or `1.2.3` in a `--version` output, or an em dash. */
export function parseToolVersion(output: string | null): string {
  return output ? (/\d+\.\d+(?:\.\d+)?/.exec(output)?.[0] ?? '\u2014') : '\u2014';
}

/** The first line of a `which`/`where` answer, or null. */
export function firstLocation(output: string | null): string | null {
  return output?.split('\n')[0]?.trim() || null;
}

function run(file: string, args: string[], cwd?: string): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(file, args, { timeout: 3000, cwd, encoding: 'utf8', windowsHide: true }, (error, stdout, stderr) => {
      resolve(error ? null : `${stdout}\n${stderr}`.trim());
    });
  });
}

/** Look each tool up on PATH and ask it for its version. Nothing is installed or started beyond `--version`. */
export async function detectTools(specs: ToolSpec[] = toolSpecs()): Promise<OnboardingToolRow[]> {
  return Promise.all(
    specs.map(async (tool): Promise<OnboardingToolRow> => {
      const where = firstLocation(await run(process.platform === 'win32' ? 'where' : 'which', [tool.bin]));
      if (!where) return { key: tool.key, name: tool.name, found: false, version: '\u2014', location: '\u2014', note: tool.note };
      const version = parseToolVersion(await run(where, ['--version']));
      return { key: tool.key, name: tool.name, found: true, version, location: tildify(where), note: tool.note };
    })
  );
}

/** The stack tags of a repo, from its package.json and a few marker files. */
export function detectStack(repoPath: string): string[] {
  const stack: string[] = [];
  try {
    const pkg = JSON.parse(readFileSync(path.join(repoPath, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const deps = { ...pkg.dependencies, ...pkg.devDependencies };
    const has = (name: string) => Object.keys(deps).some((dep) => dep === name || dep.startsWith(name));
    if (has('next')) stack.push(existsSync(path.join(repoPath, 'app')) || existsSync(path.join(repoPath, 'src', 'app')) ? 'Next.js App Router' : 'Next.js');
    if (has('typescript')) stack.push('TypeScript');
    if (has('@apollo/client') || has('graphql')) stack.push('Apollo / GraphQL');
    if (has('@tanstack/react-query')) stack.push('TanStack Query');
    if (existsSync(path.join(repoPath, 'turbo.json'))) stack.push('Turborepo');
    if (has('tailwindcss')) stack.push('Tailwind');
  } catch {
    // No package.json.
  }
  return stack;
}

/** `Branch main · git clean · 2 AI-config files already tracked (ACC will skip them)`. */
export function workspaceSummary(branch: string, dirty: boolean, tracked: number): string {
  return `Branch ${branch} \u00b7 git ${dirty ? 'dirty' : 'clean'} \u00b7 ${tracked} AI-config files already tracked${tracked ? ' (ACC will skip them)' : ''}`;
}

async function describeWorkspace(repoPath: string): Promise<{ stack: string[]; summary: string | null }> {
  const stack = detectStack(repoPath);
  const branch = await run('git', ['rev-parse', '--abbrev-ref', 'HEAD'], repoPath);
  if (branch === null) return { stack, summary: null };
  const status = await run('git', ['status', '--porcelain'], repoPath);
  const tracked = await run('git', ['ls-files', '--', 'AGENTS.md', 'CLAUDE.md', '.cursor', '.kiro', '.claude', '.codex'], repoPath);
  const count = tracked ? tracked.split('\n').filter(Boolean).length : 0;
  return { stack, summary: workspaceSummary(branch, Boolean(status), count) };
}

/** The registered workspaces as `{ id, path }`, in snapshot order. Empty when there is no database. */
async function registeredWorkspaces(home: string): Promise<{ id: string; path: string }[]> {
  const file = path.join(home, 'acc.db');
  if (!existsSync(file)) return [];
  const db = openDatabase(file);
  try {
    return (await readDashboardSnapshot(db)).repos.map((repo) => ({ id: repo.id, path: repo.path }));
  } catch {
    return [];
  } finally {
    closeDatabase(db);
  }
}

/** This machine plus the registry version. Other machines appear in the runs of GET /api/v1/workspaces. */
export async function readMachinesCore(options: { version: string; home?: string; root?: string }): Promise<MachinesReport> {
  const home = options.home ?? accHome();
  let rulesVersion: string | null = null;
  try {
    rulesVersion = loadConfig(path.join(options.root ?? resolveAccRoot(process.cwd()), 'acc.config.yaml')).rulesVersion;
  } catch {
    // No registry reachable.
  }
  const facts = readMachineFacts(home);
  const local: LocalMachineFacts | null = facts ? { ...facts, acc: options.version === '0.0.0' ? null : options.version } : null;
  const missingWorkspaces = (await registeredWorkspaces(home)).filter((repo) => !existsSync(repo.path)).map((repo) => repo.id);
  return { rulesVersion, local, missingWorkspaces };
}

export async function readOnboardingCore(options: { home?: string; root?: string } = {}): Promise<OnboardingReport> {
  const home = options.home ?? accHome();
  const facts = readMachineFacts(home);
  const tools = await detectTools();
  let registry: OnboardingReport['registry'] = { path: '', valid: false, counts: null, version: null };
  let profiles: string[] = [];
  let defaults = { profile: '', delivery: 'local', content: 'hybrid' };
  const targets: Record<string, boolean> = {};
  try {
    const root = options.root ?? resolveAccRoot(process.cwd());
    const reg = loadRegistry(root);
    const config = loadConfig(path.join(root, 'acc.config.yaml'));
    const dir = path.join(root, 'registry');
    registry = {
      path: tildify(dir),
      valid: existsSync(dir),
      counts: `${reg.rules.length} rules \u00b7 ${reg.skills.length} skills \u00b7 ${reg.prompts.length} prompts \u00b7 ${reg.agents.length} agents`,
      version: config.rulesVersion,
    };
    profiles = Object.keys(loadProfiles(root));
    defaults = { profile: profiles[0] ?? '', delivery: config.defaults.delivery, content: config.defaults.contentMode };
    for (const target of config.targets) targets[target.id] = target.enabled;
  } catch {
    // No registry: the Registry step shows Not found.
  }
  const repoPath = (await registeredWorkspaces(home))[0]?.path ?? null;
  const hasRepo = Boolean(repoPath && existsSync(repoPath));
  const detail = repoPath && hasRepo ? await describeWorkspace(repoPath) : { stack: [], summary: null };
  return {
    machine: facts ? { hostname: facts.hostname, os: facts.os, machineId: facts.machineId, node: facts.node, home: homedir() } : null,
    tools,
    registry,
    workspace: { path: repoPath ? tildify(repoPath) : '', stack: detail.stack, summary: detail.summary, hasRepo },
    profiles,
    defaults,
    targets,
    dbExists: existsSync(path.join(home, 'acc.db')),
  };
}

/** Same as `acc init` run from the server's folder (the web action did the same from the Next.js process). */
export function runInitCore(): OnboardingInitResult {
  try {
    const choice = chooseTargets(detectInstalledTools());
    const machine = initAcc(process.cwd(), { targets: choice.chosen });
    const tools = choice.chosen.length > 0 ? ` Tools: ${choice.chosen.join(', ')}.` : ' No AI tool found.';
    return { ok: true, message: `Initialized machine ${machine.machineId} (${machine.platform}).${tools}` };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'init failed' };
  }
}
