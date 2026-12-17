import 'server-only';
import { execFile } from 'node:child_process';
import { existsSync, openSync, readSync, closeSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { arch, homedir } from 'node:os';
import path from 'node:path';
import { headers } from 'next/headers';
import { acpAutoArchiveDays, acpEnabled, acpMaxHosts, contentStatus, readTelemetryConfig } from '@acc/cli';
import { loadProfiles } from '@acc/core';
import { readCatalog } from './catalog';
import { loadHandoffSwitches, type HandoffSwitches } from './handoff';
import { readDashboard, readLocalMachine, searchEntries, type SearchEntry } from './dashboard';

/* Read helpers for search, settings and onboarding. Server only (fs, child_process, headers). */

export interface SearchDoc {
  kind: 'rule' | 'skill' | 'prompt' | 'agent' | 'workspace';
  icon: 'book' | 'wand' | 'term' | 'bot' | 'folder';
  id: string;
  desc: string;
  href: string;
  tags: string[];
}

function accHome() {
  return process.env.ACC_HOME ?? path.join(homedir(), '.acc');
}

export function tildify(p: string) {
  const home = homedir();
  return p === home ? '~' : p.startsWith(home + path.sep) ? `~${p.slice(home.length)}` : p;
}

export async function readSearchData(): Promise<{ docs: SearchDoc[]; entries: SearchEntry[] }> {
  const entries = await searchEntries();
  const docs: SearchDoc[] = [];
  try {
    const { registry } = readCatalog();
    for (const rule of registry.rules) {
      docs.push({
        kind: 'rule',
        icon: 'book',
        id: rule.id,
        desc: rule.title,
        href: `/library/rules/${encodeURIComponent(rule.id)}`,
        tags: [rule.activation, `scope: ${rule.scope}`, ...(rule.locked ? ['locked'] : []), ...(rule.critical ? ['critical'] : [])],
      });
    }
    for (const skill of registry.skills) {
      docs.push({
        kind: 'skill',
        icon: 'wand',
        id: skill.name,
        desc: skill.description,
        href: `/library/skills/${encodeURIComponent(skill.name)}`,
        tags: [skill.invocation],
      });
    }
    for (const prompt of registry.prompts) {
      docs.push({ kind: 'prompt', icon: 'term', id: prompt.id, desc: prompt.title, href: `/prompts#${prompt.id}`, tags: [] });
    }
    for (const agent of registry.agents) {
      docs.push({ kind: 'agent', icon: 'bot', id: agent.name, desc: agent.description, href: `/agents#${agent.name}`, tags: agent.model ? [agent.model] : [] });
    }
  } catch {
    /* registry not found: only workspaces below */
  }
  const dash = await readDashboard();
  for (const repo of dash.repos) {
    docs.push({
      kind: 'workspace',
      icon: 'folder',
      id: repo.id,
      desc: tildify(repo.path),
      href: `/workspaces/${encodeURIComponent(repo.id)}`,
      tags: [
        `${repo.managed + repo.drift} files`,
        repo.drift > 0 ? `drift ${repo.drift}` : 'synced',
        ...(repo.rulesVersion ? [`rules@${repo.rulesVersion}`] : []),
      ],
    });
  }
  return { docs, entries };
}

function walWanted(file: string): boolean {
  try {
    const fd = openSync(file, 'r');
    try {
      const buf = Buffer.alloc(20);
      readSync(fd, buf, 0, 20, 0);
      return buf[18] === 2 && buf[19] === 2;
    } finally {
      closeSync(fd);
    }
  } catch {
    return false;
  }
}

export interface SettingsData {
  dbPath: string;
  dbInfo: string | null;
  registryPath: string | null;
  registryContents: string[];
  counts: string | null;
  host: string;
  machine: { hostname: string; os: string; machineId: string; node: string; detectedOn: string | null } | null;
  version: string;
  rulesVersion: string | null;
  spec: string | null;
  sample: { id: string; status: 'synced' | 'drift'; rulesVersion: string | null } | null;
  hostname: string | null;
  /** Per-workspace session content switch and what is stored (PRIVACY: local only). */
  content: { workspace: string; on: boolean; sessions: number; records: number; bytes: number }[];
  contentDir: string;
  /** Handoff switches: global and per repo. */
  handoff: HandoffSwitches;
  /** `experimental.acp` of machine.yaml: run Kiro or Cursor from the dashboard over ACP. */
  experimentalAcp: boolean;
  /** `experimental.acpMaxHosts`: the most agent processes ACC runs at once, child sessions counted. */
  acpMaxHosts: number;
  /** `experimental.acpAutoArchiveDays`: archive ended Agents-page sessions after this many days. 0: off. */
  acpAutoArchiveDays: number;
  /** The machine telemetry switch: `<ACC_HOME>/telemetry.on` exists. */
  telemetry: boolean;
}

function osLabel(p: string) {
  return p === 'darwin' ? 'macOS' : p === 'win32' ? 'Windows' : p === 'linux' ? 'Linux' : p;
}

export function machineFacts() {
  const local = readLocalMachine();
  if (!local) return null;
  const file = path.join(accHome(), 'machine.yaml');
  let detectedOn: string | null = null;
  try {
    const d = statSync(file).mtime;
    const pad = (n: number) => String(n).padStart(2, '0');
    detectedOn = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  } catch {
    detectedOn = null;
  }
  return {
    hostname: local.hostname,
    os: `${osLabel(local.platform)} · ${local.platform} · ${arch()}`,
    machineId: local.machineId,
    node: process.versions.node,
    detectedOn,
  };
}

export async function readSettingsData(): Promise<SettingsData> {
  const dbFile = path.join(accHome(), 'acc.db');
  let dbInfo: string | null = null;
  if (existsSync(dbFile)) {
    const kb = statSync(dbFile).size / 1024;
    dbInfo = `SQLite · ${kb >= 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(kb))} KB`}${walWanted(dbFile) ? ' · WAL on' : ''}`;
  }
  let registryPath: string | null = null;
  let registryContents: string[] = [];
  let counts: string | null = null;
  let rulesVersion: string | null = null;
  let spec: string | null = null;
  try {
    const { root, registry, config } = readCatalog();
    const dir = path.join(root, 'registry');
    if (existsSync(dir)) {
      registryPath = tildify(dir);
      registryContents = readdirSync(dir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => (entry.name === 'mcp' && existsSync(path.join(dir, 'mcp', 'servers.yaml')) ? 'mcp/servers.yaml' : `${entry.name}/`));
      counts = `${registry.rules.length} rules · ${registry.skills.length} skills · ${registry.prompts.length} prompts`;
    }
    rulesVersion = config.rulesVersion;
    const specFile = path.join(root, 'docs', 'spec-phase0.md');
    if (existsSync(specFile)) {
      const v = /Draft v(\d+\.\d+)/.exec(readFileSync(specFile, 'utf8').slice(0, 2000))?.[1];
      spec = v ? `docs/spec-phase0.md v${v}` : 'docs/spec-phase0.md';
    }
  } catch {
    /* no registry */
  }
  let version = '—';
  try {
    version = (JSON.parse(readFileSync(path.join(process.cwd(), 'package.json'), 'utf8')) as { version?: string }).version ?? '—';
  } catch {
    version = '—';
  }
  const dash = await readDashboard();
  const first = dash.repos[0];
  const machine = machineFacts();
  return {
    dbPath: tildify(dbFile),
    dbInfo,
    registryPath,
    registryContents,
    counts,
    host: (await headers()).get('host') ?? '—',
    machine,
    version,
    rulesVersion,
    spec,
    sample: first ? { id: first.id, status: first.drift > 0 ? 'drift' : 'synced', rulesVersion: first.rulesVersion } : null,
    hostname: machine?.hostname ?? null,
    content: (() => {
      try {
        return contentStatus().map((row) => ({ workspace: row.workspace, on: row.state === 'on', ...row.summary }));
      } catch {
        return [];
      }
    })(),
    contentDir: tildify(path.join(accHome(), 'content')),
    handoff: await loadHandoffSwitches(),
    experimentalAcp: acpEnabled(),
    acpMaxHosts: acpMaxHosts(),
    acpAutoArchiveDays: acpAutoArchiveDays(),
    telemetry: readTelemetryConfig().enabled,
  };
}

/* ---------- onboarding ---------- */

export interface ToolRow {
  key: string;
  name: string;
  found: boolean;
  version: string;
  location: string;
  note: string;
}

function run(file: string, args: string[], cwd?: string): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(file, args, { timeout: 3000, cwd, encoding: 'utf8', windowsHide: true }, (error, stdout, stderr) => {
      resolve(error ? null : `${stdout}\n${stderr}`.trim());
    });
  });
}

async function locate(bin: string): Promise<string | null> {
  const out = await run(process.platform === 'win32' ? 'where' : 'which', [bin]);
  return out?.split('\n')[0]?.trim() || null;
}

const TOOLS: { key: string; name: string; bin: string; note: string }[] = [
  { key: 'cursor', name: 'Cursor', bin: 'cursor', note: 'adapter: cursor' },
  { key: 'kiro', name: 'Kiro', bin: 'kiro', note: 'adapter: kiro' },
  { key: 'claude-code', name: 'Claude Code', bin: 'claude', note: 'adapter: claude-code (off by default)' },
  { key: 'codex', name: 'Codex', bin: 'codex', note: 'adapter: codex (off by default)' },
  { key: 'hermes', name: 'Hermes Agent', bin: 'hermes', note: 'adapter: hermes (off by default)' },
  { key: 'python', name: 'python', bin: process.platform === 'win32' ? 'python' : 'python3', note: 'needed by Spec Kit' },
  { key: 'uv', name: 'uv', bin: 'uv', note: 'installs specify' },
  { key: 'specify', name: 'specify', bin: 'specify', note: 'Spec Kit CLI. Install from the Spec Kit page' },
];

export async function detectTools(): Promise<ToolRow[]> {
  return Promise.all(
    TOOLS.map(async (tool) => {
      const where = await locate(tool.bin);
      if (!where) return { key: tool.key, name: tool.name, found: false, version: '—', location: '—', note: tool.note };
      const out = await run(where, ['--version']);
      const version = out ? (/\d+\.\d+(?:\.\d+)?/.exec(out)?.[0] ?? '—') : '—';
      return { key: tool.key, name: tool.name, found: true, version, location: tildify(where), note: tool.note };
    })
  );
}

export interface OnboardingData {
  machine: { hostname: string; os: string; machineId: string; node: string; home: string } | null;
  tools: ToolRow[];
  registry: { path: string; valid: boolean; counts: string | null; version: string | null };
  workspace: { path: string; stack: string[]; summary: string | null; hasRepo: boolean };
  profiles: string[];
  defaults: { profile: string; delivery: string; content: string };
  targets: Record<string, boolean>;
  dbExists: boolean;
}

async function describeWorkspace(repoPath: string): Promise<{ stack: string[]; summary: string | null }> {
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
    /* no package.json */
  }
  const branch = await run('git', ['rev-parse', '--abbrev-ref', 'HEAD'], repoPath);
  if (branch === null) return { stack, summary: null };
  const status = await run('git', ['status', '--porcelain'], repoPath);
  const tracked = await run('git', ['ls-files', '--', 'AGENTS.md', 'CLAUDE.md', '.cursor', '.kiro', '.claude', '.codex'], repoPath);
  const count = tracked ? tracked.split('\n').filter(Boolean).length : 0;
  return {
    stack,
    summary: `Branch ${branch} · git ${status ? 'dirty' : 'clean'} · ${count} AI-config files already tracked${count ? ' (ACC will skip them)' : ''}`,
  };
}

export async function readOnboardingData(): Promise<OnboardingData> {
  const local = machineFacts();
  const tools = await detectTools();
  let registry: OnboardingData['registry'] = { path: '', valid: false, counts: null, version: null };
  let profiles: string[] = [];
  let defaults = { profile: '', delivery: 'local', content: 'hybrid' };
  const targets: Record<string, boolean> = {};
  try {
    const { root, registry: reg, config } = readCatalog();
    const dir = path.join(root, 'registry');
    registry = {
      path: tildify(dir),
      valid: existsSync(dir),
      counts: `${reg.rules.length} rules · ${reg.skills.length} skills · ${reg.prompts.length} prompts · ${reg.agents.length} agents`,
      version: config.rulesVersion,
    };
    profiles = Object.keys(loadProfiles(root));
    defaults = { profile: profiles[0] ?? '', delivery: config.defaults.delivery, content: config.defaults.contentMode };
    for (const target of config.targets) targets[target.id] = target.enabled;
  } catch {
    /* no registry */
  }
  const dash = await readDashboard();
  const repo = dash.repos[0];
  const hasRepo = Boolean(repo && existsSync(repo.path));
  const detail = repo && hasRepo ? await describeWorkspace(repo.path) : { stack: [], summary: null };
  return {
    machine: local ? { hostname: local.hostname, os: local.os, machineId: local.machineId, node: local.node, home: homedir() } : null,
    tools,
    registry,
    workspace: { path: repo ? tildify(repo.path) : '', stack: detail.stack, summary: detail.summary, hasRepo },
    profiles,
    defaults,
    targets,
    dbExists: existsSync(path.join(accHome(), 'acc.db')),
  };
}
