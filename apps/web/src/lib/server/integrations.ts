import 'server-only';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { resolveAccRoot, speckitStatus } from '@acc/cli';
import {
  SPEC_STAGES,
  coreStatus,
  lintRegistry,
  loadConfig,
  loadMcpServers,
  loadProfiles,
  loadRegistry,
  observeAgents,
  parseSpecFeature,
  specHeadlineAgent,
} from '@acc/core';
import { closeDatabase, listSpecSessionFacts, managedFiles, openDatabase, readFlowAssignments } from '@acc/db';
import { homedir } from 'node:os';
import { readDashboard } from './dashboard';
import { measureSpeckitRead } from './speckit-read-measurement';
import { measureTargetsRead } from './targets-read-measurement';
import { measureMcpRead } from './mcp-read-measurement';

/* Read helpers for the Targets, MCP & Hooks, Spec Kit, Workflow and Agent console pages. Server only. */

function accRoot() {
  return resolveAccRoot(process.cwd());
}

function safeRead(file: string): string {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

function safeDir(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

/** "today 09:12", "yesterday 15:40", "3 days ago" (workflow.html / speckit.html wording). */
export function when(ms: number, now = Date.now()): string {
  const d = new Date(ms);
  const startToday = new Date(now);
  startToday.setHours(0, 0, 0, 0);
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const days = Math.floor((startToday.getTime() - ms) / 86_400_000) + 1;
  if (ms >= startToday.getTime()) return `today ${hm}`;
  if (days <= 1) return `yesterday ${hm}`;
  return `${days} days ago`;
}

export function ago(ms: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)} h ago`;
  const days = Math.floor(s / 86_400);
  if (days === 1) return 'yesterday';
  if (days < 14) return `${days} days ago`;
  return `${Math.floor(days / 7)} weeks ago`;
}

/* ---------------------------------------------------------------- targets */

export interface Row {
  label: string;
  value: string;
  mono?: boolean;
  truncate?: boolean;
  tab?: boolean;
}

export interface TargetCard {
  id: string;
  name: string;
  letter: string;
  chart: 1 | 2 | 3 | 4 | 5 | null;
  meta: string;
  custom: boolean;
  enabled: boolean;
  tags: { label: string; on: boolean }[];
  rows: Row[];
  drift: number;
  offByDefault: boolean;
  files: number;
  workspaces: number;
}

export interface MatrixCell {
  kind: 'ok' | 'drift' | 'off' | 'skipped';
  n: number;
}

export interface TargetsData {
  cards: TargetCard[];
  matrix: { columns: { id: string; name: string }[]; rows: { id: string; cells: MatrixCell[] }[] };
  totalWorkspaces: number;
}

const BUILTIN: Record<
  string,
  { name: string; letter: string; chart: 1 | 2 | 3 | 4 | 5; key: string | null; output: string; note: string | null; rulesLabel?: string }
> = {
  cursor: { name: 'Cursor', letter: 'C', chart: 1, key: 'cursor-agent', output: '.cursor/rules/acc/**/*.mdc', note: null },
  kiro: { name: 'Kiro', letter: 'K', chart: 2, key: 'kiro-cli', output: '.kiro/steering/acc-*.md', note: null },
  'agents-md': { name: 'AGENTS.md', letter: 'A', chart: 3, key: null, output: 'AGENTS.md (region)', note: null, rulesLabel: 'rules (index)' },
  'claude-code': {
    name: 'Claude Code',
    letter: 'CC',
    chart: 5,
    key: 'claude',
    output: '.claude/rules/acc/**/*.md',
    note: 'Also writes CLAUDE.local.md (@AGENTS.md)',
  },
  codex: { name: 'Codex', letter: 'Cx', chart: 4, key: 'codex', output: 'AGENTS.override.md', note: 'AGENTS.override.md · 32 KiB limit' },
  hermes: {
    name: 'Hermes Agent',
    letter: 'H',
    chart: 3,
    key: null,
    output: '~/.hermes/config.yaml (mcp_servers, user-level)',
    note: 'Reads AGENTS.md (turn on AGENTS.md) · MCP in ~/.hermes/config.yaml',
    rulesLabel: 'no rule files',
  },
};

const DEFAULT_OFF = new Set(['claude-code', 'codex', 'hermes']);

function adapterInfo(root: string, use: string): { version: string | null; caps: Record<'skills' | 'agents' | 'mcp' | 'hooks', boolean> } {
  let dir: string | null = null;
  if (use.startsWith('builtin:')) dir = path.join(root, 'packages', 'adapters', use.slice('builtin:'.length));
  else if (use.startsWith('.') || use.startsWith('/')) dir = path.resolve(root, use);
  const caps = { skills: false, agents: false, mcp: false, hooks: false };
  if (!dir) return { version: null, caps };
  let version: string | null = null;
  try {
    version = (JSON.parse(safeRead(path.join(dir, 'package.json'))) as { version?: string }).version ?? null;
  } catch {
    version = null;
  }
  const src = safeRead(path.join(dir, 'src', 'index.ts'));
  caps.skills = /export function render\w*Skills\b/.test(src);
  caps.agents = /export function render\w*Agents\b/.test(src);
  caps.mcp = /export function render\w*Mcp\b/.test(src);
  caps.hooks = /export function render\w*Hooks\b/.test(src);
  return { version, caps };
}

async function managed(count: { databaseConnections: number }) {
  const file = path.join(process.env.ACC_HOME ?? path.join(homedir(), '.acc'), 'acc.db');
  if (!existsSync(file)) return [];
  count.databaseConnections += 1;
  const db = openDatabase(file);
  const rows = await db.select().from(managedFiles);
  closeDatabase(db);
  return rows.map((row) => ({ workspaceId: row.workspaceId, targetId: row.targetId, status: row.status }));
}

export async function readTargetsData(): Promise<TargetsData> {
  return measureTargetsRead(async (count) => {
    const root = accRoot();
    const config = loadConfig(path.join(root, 'acc.config.yaml'));
    const dash = await readDashboard();
    const files = await managed(count);
    const repoIds = dash.repos.map((repo) => repo.id);
    const stat = (targetId: string, workspaceId?: string) => {
      const owned = files.filter((file) => file.targetId === targetId && (!workspaceId || file.workspaceId === workspaceId));
      return {
        total: owned.length,
        drift: owned.filter((file) => file.status === 'drift').length,
        skipped: owned.filter((file) => file.status === 'tracked-skipped').length,
        workspaces: new Set(owned.map((file) => file.workspaceId)).size,
      };
    };
    const cards: TargetCard[] = config.targets.map((target) => {
      const builtin = target.use.startsWith('builtin:') ? BUILTIN[target.id] : undefined;
      count.adapterInspections += 1;
      const info = adapterInfo(root, target.use);
      const s = stat(target.id);
      const source = target.use.startsWith('builtin:') ? 'builtin' : target.use.startsWith('.') || target.use.startsWith('/') ? 'file' : 'npm';
      const meta = [target.id, source, info.version ? `v${info.version}` : ''].filter(Boolean).join(' · ');
      const tags = [
        { label: builtin?.rulesLabel ?? 'rules', on: true },
        { label: 'skills', on: info.caps.skills },
        ...(builtin?.rulesLabel ? [] : [{ label: 'agents', on: info.caps.agents }]),
        { label: 'mcp', on: info.caps.mcp },
        ...(builtin?.rulesLabel ? [] : [{ label: 'hooks', on: info.caps.hooks }]),
      ];
      const rows: Row[] = [];
      const options = (target as { options?: Record<string, unknown> }).options;
      if (builtin) {
        if (builtin.key && (target.enabled || builtin.note)) rows.push({ label: 'Spec Kit key', value: builtin.key, mono: true });
        if (!builtin.key && options && typeof options.mode === 'string') rows.push({ label: 'Options', value: `mode: ${options.mode}`, mono: true });
        rows.push({ label: 'Workspaces', value: `${s.workspaces} / ${repoIds.length}` });
        if (target.enabled) rows.push({ label: 'Output', value: builtin.output, mono: true, truncate: true });
        else if (builtin.note) rows.push({ label: 'Note', value: builtin.note });
      } else {
        rows.push({ label: 'Package', value: target.use, mono: true, truncate: true });
        rows.push({ label: 'Workspaces', value: `${s.workspaces} / ${repoIds.length}` });
      }
      return {
        id: target.id,
        name: builtin?.name ?? target.id.charAt(0).toUpperCase() + target.id.slice(1),
        letter: builtin?.letter ?? target.id.charAt(0).toUpperCase(),
        chart: builtin?.chart ?? null,
        meta,
        custom: !builtin,
        enabled: target.enabled,
        tags,
        rows,
        drift: s.drift,
        offByDefault: DEFAULT_OFF.has(target.id) && !target.enabled,
        files: s.total,
        workspaces: s.workspaces,
      };
    });
    const matrix = {
      // Only the adapters that are switched on get a column.
      columns: cards.filter((card) => card.enabled).map((card) => ({ id: card.id, name: card.name })),
      rows: repoIds.map((id) => ({
        id,
        cells: cards
          .filter((card) => card.enabled)
          .map((card): MatrixCell => {
            const s = stat(card.id, id);
            if (s.drift > 0) return { kind: 'drift', n: s.drift };
            if (s.skipped > 0 && s.skipped === s.total) return { kind: 'skipped', n: s.skipped };
            if (s.total > 0) return { kind: 'ok', n: s.total };
            return { kind: 'off', n: 0 };
          }),
      })),
    };
    return { cards, matrix, totalWorkspaces: repoIds.length };
  });
}

/* -------------------------------------------------------------------- mcp */

export interface McpAdapterCol {
  id: string;
  short: string;
  name: string;
  on: boolean;
}

export interface McpServerRow {
  id: string;
  enabled: boolean;
  transport: 'stdio' | 'http';
  command: string;
  env: string[];
  profiles: string[];
  scopeUser: boolean;
  source: boolean;
  delivery: boolean[];
  lint: string | null;
}

export interface HookRow {
  name: string;
  command: string;
  event: string;
  canonical: string;
  drift: number;
}

export interface HookAdapterRow {
  short: string;
  name: string;
  path: string;
  on: boolean;
  hooks: number;
  drift: number;
}

export interface McpData {
  adapters: McpAdapterCol[];
  servers: McpServerRow[];
  hooks: HookRow[];
  hookAdapters: HookAdapterRow[];
  lint: { file: string; message: string }[];
}

const CANONICAL: Record<string, string> = { sessionStart: 'session.start', preToolUse: 'tool.pre', postToolUse: 'tool.post', stop: 'stop' };

function serverBlocks(text: string): Record<string, string> {
  const blocks: Record<string, string> = {};
  let current: string | null = null;
  for (const line of text.split('\n')) {
    const head = /^ {2}([\w.-]+):\s*$/.exec(line);
    if (head?.[1]) {
      current = head[1];
      blocks[current] = '';
    } else if (current) blocks[current] += `${line}\n`;
  }
  return blocks;
}

export async function readMcpData(): Promise<McpData> {
  return measureMcpRead(async (count) => {
    const root = accRoot();
    const config = loadConfig(path.join(root, 'acc.config.yaml'));
    const dash = await readDashboard();
    const enabledTarget = (id: string) => config.targets.some((target) => target.id === id && target.enabled);
    const adapters: McpAdapterCol[] = [
      { id: 'cursor', short: 'C', name: 'Cursor', on: false },
      { id: 'kiro', short: 'K', name: 'Kiro', on: false },
      { id: 'claude-code', short: 'CC', name: 'Claude', on: false },
      { id: 'codex', short: 'Cx', name: 'Codex', on: false },
      { id: 'hermes', short: 'H', name: 'Hermes', on: false },
    ]
      .map((adapter) => {
        const enabled = enabledTarget(adapter.id);
        if (enabled) count.adapterInspections += 1;
        return { ...adapter, on: enabled && adapterInfo(root, `builtin:${adapter.id}`).caps.mcp };
      })
      // A column for an adapter that is off is not drawn.
      .filter((adapter) => adapter.on);
    const raw = safeRead(path.join(root, 'registry', 'mcp', 'servers.yaml'));
    const blocks = serverBlocks(raw);
    const profiles = loadProfiles(root) as Record<string, { mcp?: string[] }>;
    const lint = lintRegistry(root).map((issue) => ({ file: issue.file, message: issue.message }));
    const servers: McpServerRow[] = loadMcpServers(root).map((server) => {
      const block = blocks[server.id] ?? '';
      const enabled = !/^\s*enabled:\s*false/m.test(block);
      const env = [...new Set([...block.matchAll(/\$\{env:([A-Za-z0-9_]+)\}/g)].map((match) => match[1] ?? ''))].filter(Boolean);
      const inProfiles = Object.entries(profiles)
        .filter(([, profile]) => profile.mcp?.includes(server.id))
        .map(([name]) => name);
      const source = server.id === 'acc';
      return {
        id: server.id,
        enabled,
        transport: server.url ? 'http' : 'stdio',
        command: server.url ?? [server.command, ...(server.args ?? [])].filter(Boolean).join(' '),
        env,
        profiles: source ? ['all'] : inProfiles,
        scopeUser: /^\s*scope:\s*user/m.test(block),
        source,
        delivery: adapters.map((adapter) => enabled && adapter.on),
        lint: lint.some((issue) => issue.file.includes('mcp') && issue.message.includes(server.id)) ? 'Lint: literal secret' : null,
      };
    });
    const hookDir = path.join(root, 'registry', 'hooks');
    const hookDrift = dash.events.filter((event) => !event.resolvedAt && /hook/i.test(event.path)).length;
    const hooks: HookRow[] = safeDir(hookDir)
      .filter((file) => file.endsWith('.json'))
      .flatMap((file) => {
        try {
          count.hookFileReads += 1;
          const parsed = JSON.parse(safeRead(path.join(hookDir, file))) as { event: string; command: string } | { event: string; command: string }[];
          return (Array.isArray(parsed) ? parsed : [parsed]).map((hook) => ({
            name: file.replace(/\.json$/, ''),
            command: hook.command,
            event: hook.event,
            canonical: CANONICAL[hook.event] ?? hook.event,
            drift: hookDrift,
          }));
        } catch {
          return [];
        }
      });
    const hookAdapters: HookAdapterRow[] = [
      { id: 'cursor', short: 'C', name: 'Cursor', path: '.cursor/hooks.json' },
      { id: 'kiro', short: 'K', name: 'Kiro', path: '.kiro/hooks/acc-*.json' },
      { id: 'claude-code', short: 'CC', name: 'Claude Code', path: '.claude/settings.local.json' },
      { id: 'codex', short: 'Cx', name: 'Codex', path: '.codex/hooks.json · needs trust' },
    ]
      .map((adapter) => ({
        short: adapter.short,
        name: adapter.name,
        path: adapter.path,
        on: enabledTarget(adapter.id),
        hooks: hooks.length,
        drift: dash.events.filter((event) => !event.resolvedAt && event.path.includes(adapter.path.split('/')[0] ?? '#') && /hook/i.test(event.path)).length,
      }))
      .filter((adapter) => adapter.on);
    return { adapters, servers, hooks, hookAdapters, lint };
  });
}

/* ------------------------------------------------------------- spec files */

export interface SpecInfo {
  name: string;
  files: string[];
  hasSpec: boolean;
  hasPlan: boolean;
  hasTasks: boolean;
  clarified: boolean;
  done: number;
  total: number;
  mtime: number;
  birth: number;
  /** One dot per `SPEC_STAGES` entry (specify ... converge, done): 'd' done, 'r' running, '' not started. */
  phases: ('d' | 'r' | '')[];
  /** The spec went past clarify and spec.md has no Clarifications section. */
  skipClarify: boolean;
}

function analyzeSpec(wsPath: string, name: string): SpecInfo {
  const dir = path.join(wsPath, 'specs', name);
  const files = safeDir(dir);
  const spec = safeRead(path.join(dir, 'spec.md'));
  const tasks = safeRead(path.join(dir, 'tasks.md'));
  const done = (tasks.match(/^\s*- \[[xX]\]/gm) ?? []).length;
  const open = (tasks.match(/^\s*- \[ \]/gm) ?? []).length;
  const total = done + open;
  let mtime = 0;
  let birth = Number.MAX_SAFE_INTEGER;
  for (const file of [...files.map((f) => path.join(dir, f)), dir]) {
    try {
      const st = statSync(file);
      mtime = Math.max(mtime, st.mtimeMs);
      birth = Math.min(birth, st.birthtimeMs || st.mtimeMs);
    } catch {
      /* ignore */
    }
  }
  const hasSpec = files.includes('spec.md');
  const hasPlan = files.includes('plan.md');
  const hasTasks = files.includes('tasks.md');
  const clarified = hasSpec && (!/NEEDS CLARIFICATION/.test(spec) || /^##\s+Clarifications/m.test(spec));
  const stage = parseSpecFeature(dir, name)?.stage;
  const status = coreStatus(stage);
  const dot = (value: 'done' | 'running' | 'not_started'): 'd' | 'r' | '' => (value === 'done' ? 'd' : value === 'running' ? 'r' : '');
  return {
    name,
    files,
    hasSpec,
    hasPlan,
    hasTasks,
    clarified,
    done,
    total,
    mtime,
    birth: birth === Number.MAX_SAFE_INTEGER ? mtime : birth,
    phases: SPEC_STAGES.map((item) => (item === 'done' ? (stage === 'done' ? 'd' : '') : dot(status[item]))),
    skipClarify: Boolean(stage) && ['plan', 'tasks', 'implement', 'converge', 'done'].includes(stage ?? '') && !/^#{2,3}\s+Clarifications?\b/im.test(spec),
  };
}

function listSpecs(wsPath: string, count: { specDirectories: number }): SpecInfo[] {
  count.specDirectories += 1;
  return safeDir(path.join(wsPath, 'specs'))
    .filter((name) => {
      if (!/^\d{3}-/.test(name)) return false;
      count.specDirectories += 1;
      return safeDir(path.join(wsPath, 'specs', name)).length > 0;
    })
    .map((name) => analyzeSpec(wsPath, name))
    .sort((a, b) => b.name.localeCompare(a.name));
}

/* ---------------------------------------------------------------- speckit */

export interface SpeckitWorkspace {
  id: string;
  pathMissing: boolean;
  installed: boolean;
  integrations: string[];
  preset: string | null;
}

export interface SpeckitConstitution {
  id: string;
  version: string | null;
  amended: string | null;
  status: 'present' | 'behind' | 'none';
  latest: string | null;
}

export interface SpeckitSpecRow {
  workspace: string;
  name: string;
  phases: ('d' | 'r' | '')[];
  done: number;
  total: number;
  updated: string;
  /** Tools of the sessions that worked on this spec (`kiro`, `cursor`, ...). Empty when none is recorded. */
  agents: string[];
  /** The agent assigned to the whole flow, else the tool of the latest linked session. */
  agent: { id: string; source: 'assigned' | 'session' } | null;
  skipClarify: boolean;
}

export interface SpeckitData {
  specifyVersion: string | null;
  presetName: string;
  presetFiles: number;
  integrationsInUse: string[];
  integrationTotal: number;
  workspaces: SpeckitWorkspace[];
  constitutions: SpeckitConstitution[];
  specs: SpeckitSpecRow[];
  repoIds: string[];
}

const INTEGRATION_KEYS = ['cursor-agent', 'kiro-cli', 'claude', 'codex', 'generic'];

function integrationsOf(wsPath: string): string[] {
  try {
    const opts = JSON.parse(safeRead(path.join(wsPath, '.specify', 'init-options.json'))) as Record<string, unknown>;
    const out: string[] = [];
    for (const key of ['integration', 'ai']) {
      const value = opts[key];
      if (typeof value === 'string' && value && value !== 'none') out.push(value);
    }
    if (Array.isArray(opts.integrations)) for (const value of opts.integrations) if (typeof value === 'string') out.push(value);
    if (out.length > 0) return [...new Set(out)];
  } catch {
    /* fall through to directory scan */
  }
  const found: string[] = [];
  const has = (dir: string) => safeDir(path.join(wsPath, dir)).some((file) => file.startsWith('speckit.') || file.startsWith('speckit-'));
  if (has('.cursor/commands')) found.push('cursor-agent');
  if (has('.kiro/prompts')) found.push('kiro-cli');
  if (has('.claude/commands')) found.push('claude');
  if (has('.codex/prompts')) found.push('codex');
  return found;
}

function presetOf(wsPath: string): string | null {
  const dir = path.join(wsPath, '.specify', 'presets');
  const name = safeDir(dir).find((entry) => !entry.startsWith('.'));
  if (!name) return null;
  const version = /^version:\s*['"]?([\w.-]+)/m.exec(safeRead(path.join(dir, name, 'preset.yml')))?.[1];
  return version ? `${name} ${version}` : name;
}

function constitutionOf(wsPath: string): { version: string | null; mtime: number } | null {
  const file = path.join(wsPath, '.specify', 'memory', 'constitution.md');
  if (!existsSync(file)) return null;
  const text = safeRead(file);
  const version = /\*{0,2}Version\*{0,2}\s*[:=]\s*\*{0,2}\s*v?([0-9][\w.]*)/i.exec(text)?.[1] ?? null;
  return { version, mtime: statSync(file).mtimeMs };
}

function cmpVersion(a: string, b: string): number {
  const pa = a.split('.').map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

type SpecFacts = { facts: ReturnType<typeof listSpecSessionFacts>; assignments: Map<string, Record<string, string>> };

/** Sessions that may belong to a spec and the flow assignments, per workspace, from acc.db. Empty when there is no database. */
function specFactsByWorkspace(items: { id: string; features: string[] }[]): Map<string, SpecFacts> {
  const out = new Map<string, SpecFacts>();
  const file = path.join(process.env.ACC_HOME ?? path.join(homedir(), '.acc'), 'acc.db');
  if (!existsSync(file)) return out;
  const db = openDatabase(file);
  try {
    for (const item of items) {
      out.set(item.id, {
        facts: listSpecSessionFacts(db, item.id),
        assignments: new Map(item.features.map((feature) => [feature, readFlowAssignments(db, item.id, feature)])),
      });
    }
  } catch {
    // An old database without the tables: show no agents.
  } finally {
    closeDatabase(db);
  }
  return out;
}

export async function readSpeckitData(): Promise<SpeckitData> {
  return measureSpeckitRead(async (count) => {
    const status = speckitStatus(process.cwd());
    const dash = await readDashboard();
    const now = Date.now();
    count.workspaces = dash.repos.length;
    const workspaces: SpeckitWorkspace[] = dash.repos.map((repo) => {
      const exists = existsSync(repo.path);
      const installed = exists && existsSync(path.join(repo.path, '.specify'));
      return {
        id: repo.id,
        pathMissing: !exists,
        installed,
        integrations: installed ? integrationsOf(repo.path) : [],
        preset: installed ? presetOf(repo.path) : null,
      };
    });
    const found = dash.repos.map((repo) => ({ id: repo.id, c: existsSync(repo.path) ? constitutionOf(repo.path) : null }));
    const versions = found.flatMap((item) => (item.c?.version ? [item.c.version] : []));
    const latest = versions.sort(cmpVersion).at(-1) ?? null;
    const constitutions: SpeckitConstitution[] = found.map(({ id, c }) => ({
      id,
      version: c?.version ?? null,
      amended: c ? ago(c.mtime, now) : null,
      status: !c ? 'none' : c.version && latest && cmpVersion(c.version, latest) < 0 ? 'behind' : 'present',
      latest,
    }));
    const specsByRepo = new Map(dash.repos.map((repo) => [repo.id, existsSync(repo.path) ? listSpecs(repo.path, count) : []]));
    const facts = specFactsByWorkspace(dash.repos.map((repo) => ({ id: repo.id, features: (specsByRepo.get(repo.id) ?? []).map((spec) => spec.name) })));
    const specs: SpeckitSpecRow[] = dash.repos.flatMap((repo) =>
      (specsByRepo.get(repo.id) ?? []).map((spec) => {
        const known = facts.get(repo.id);
        const observed = observeAgents({
          featureId: spec.name,
          stage: undefined,
          hasClarifications: false,
          hasConvergence: false,
          sessions: known?.facts ?? [],
        });
        const headline = specHeadlineAgent(known?.assignments.get(spec.name) ?? {}, known?.facts ?? [], observed.sessionIds);
        return {
          workspace: repo.id,
          name: spec.name,
          phases: spec.phases,
          done: spec.done,
          total: spec.total,
          updated: ago(spec.mtime, now),
          agents: observed.flow,
          agent: headline ? { id: headline.agent, source: headline.source } : null,
          skipClarify: spec.skipClarify,
        };
      })
    );
    return {
      specifyVersion: status.specifyVersion,
      presetName: path.basename(status.presetPath),
      presetFiles: status.presetFiles.length,
      integrationsInUse: [...new Set(workspaces.flatMap((ws) => ws.integrations))],
      integrationTotal: INTEGRATION_KEYS.length,
      workspaces,
      constitutions,
      specs,
      repoIds: dash.repos.map((repo) => repo.id),
    };
  });
}

/* ---------------------------------------------------------------- console */

export interface ConsoleData {
  repos: string[];
  prompts: { id: string; body: string }[];
}

export async function readConsoleData(): Promise<ConsoleData> {
  const dash = await readDashboard();
  let prompts: ConsoleData['prompts'] = [];
  try {
    prompts = loadRegistry(accRoot()).prompts.map((prompt) => ({ id: prompt.id, body: prompt.body.trim() }));
  } catch {
    prompts = [];
  }
  return { repos: dash.repos.map((repo) => repo.id), prompts };
}

export interface SpeckitExtension {
  id: string;
  /** First heading of extension.md, when there is one. */
  title: string | null;
  files: string[];
}

/** Spec Kit extensions kept in registry/speckit/extensions/<id>/. */
export async function readSpeckitExtensions(): Promise<SpeckitExtension[]> {
  const dir = path.join(resolveAccRoot(process.cwd()), 'registry', 'speckit', 'extensions');
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => statSync(path.join(dir, name)).isDirectory())
    .sort()
    .map((id) => {
      const files = readdirSync(path.join(dir, id)).filter((name) => !name.startsWith('.'));
      const main = path.join(dir, id, 'extension.md');
      const title = existsSync(main) ? (/^#\s+(.+)$/m.exec(readFileSync(main, 'utf8'))?.[1] ?? null) : null;
      return { id, title, files };
    });
}
