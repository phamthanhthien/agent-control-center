import 'server-only';
import { existsSync, readFileSync } from 'node:fs';
import { arch, homedir, release, type } from 'node:os';
import path from 'node:path';
import { closeDatabase, openDatabase, readWorkspacesCore, type WorkspacesCore } from '@acc/db';
import { loadHooks, loadMcpServers } from '@acc/core';
import { readCatalog } from './catalog';
import { readLocalMachine } from './dashboard';
import { measureMonitorRead } from './monitor-measurement';
import { readViaServer } from './read-mode';

export type RepoStatus = 'drift' | 'synced' | 'running' | 'error' | 'disabled';
export type DriftFlag = 'bootstrap' | 'critical' | 'mcp' | 'generated';

export interface MDrift {
  id: string;
  workspaceId: string;
  machineId: string;
  path: string;
  expected: string;
  actual: string | null;
  detectedBy: string;
  resolvedAt: string | null;
  targetId: string | null;
  flag: DriftFlag;
}

export interface MRun {
  id: string;
  workspaceId: string;
  machineId: string;
  rulesVersion: string;
  contentMode: string;
  result: string;
  startedAt: string;
  finishedAt: string | null;
  files: number;
}

export interface MRepo {
  id: string;
  path: string;
  displayPath: string;
  delivery: string;
  contentMode: string;
  status: RepoStatus;
  drift: number;
  managed: number;
  skipped: number;
  adapters: string[];
  rulesVersion: string | null;
  lastMachine: string | null;
  lastSyncAt: string | null;
  pathMissing: boolean;
  branch: string | null;
  /** The owner turned the workspace off: sync skips it. */
  disabled: boolean;
  /** Project-only mode is on: global rules, skills and memories stay out of this repo. */
  projectOnly: boolean;
}

export interface MMachine {
  id: string;
  hostname: string;
  platform: string;
  os: string | null;
  acc: string | null;
  node: string | null;
  current: boolean;
  firstSeen: string | null;
  lastSeen: string | null;
}

export interface MTarget {
  id: string;
  use: string;
  enabled: boolean;
  mode: string | null;
  version: string | null;
  workspaces: number;
  drift: number;
}

export interface MRule {
  id: string;
  title: string;
  activation: string;
  globs: string[];
  scope: string;
  critical: boolean;
  locked: boolean;
  via: 'file' | 'mcp';
}

export interface MonitorData {
  nowMs: number;
  rulesVersion: string | null;
  defaultMode: string;
  criticalRules: number;
  /** Every workspace id, also when the read was narrowed to one workspace (`repos` then holds only that one). */
  repoIds: string[];
  repos: MRepo[];
  runs: MRun[];
  /** Files whose status is `drift` right now. The page never needs the other managed files, so they are not read into memory. */
  driftFiles: { workspaceId: string; path: string }[];
  drift: MDrift[];
  machines: MMachine[];
  targets: MTarget[];
  rules: MRule[];
  mcp: { id: string; transport: 'stdio' | 'http'; detail: string }[];
  hooks: { event: string; command: string }[];
  local: { machineId: string; hostname: string } | null;
}

const home = () => process.env.ACC_HOME ?? path.join(homedir(), '.acc');

function shorten(p: string): string {
  const h = homedir();
  return p === h ? '~' : p.startsWith(h + path.sep) ? `~${p.slice(h.length)}` : p;
}

function gitBranch(repoPath: string): string | null {
  try {
    const head = readFileSync(path.join(repoPath, '.git', 'HEAD'), 'utf8').trim();
    const ref = /^ref: refs\/heads\/(.+)$/.exec(head)?.[1];
    return ref ?? (head ? head.slice(0, 7) : null);
  } catch {
    return null;
  }
}

function pkgVersion(file: string): string | null {
  try {
    return (JSON.parse(readFileSync(file, 'utf8')) as { version?: string }).version ?? null;
  } catch {
    return null;
  }
}

const ADAPTER_DIR: Record<string, string> = {
  cursor: 'cursor',
  kiro: 'kiro',
  'agents-md': 'agents-md',
  'claude-code': 'claude-code',
  codex: 'codex',
  hermes: 'hermes',
};

/** Every workspace, run and drift event. With `workspaceId`, only that workspace's rows (the workspace page). */
export async function readMonitor(workspaceId?: string): Promise<MonitorData> {
  return measureMonitorRead((count) => readMonitorMeasured(count, workspaceId));
}

const EMPTY_CORE: WorkspacesCore = { ids: [], workspaces: [], runs: [], drift: [], driftFiles: [], targets: [] };

/** The database part: from the local server in server mode, else from this process. The same SQL function answers both. */
async function readCore(count: { connections: number; queries: number }, workspaceId?: string): Promise<WorkspacesCore> {
  const served = await readViaServer<WorkspacesCore>((client) =>
    workspaceId ? client.api.v1.workspaces[':id'].$get({ param: { id: workspaceId } }) : client.api.v1.workspaces.$get()
  );
  if (served) return served;
  const file = path.join(home(), 'acc.db');
  if (!existsSync(file)) return EMPTY_CORE;
  count.connections++;
  const db = openDatabase(file);
  try {
    return readWorkspacesCore(db, { workspaceId, onQuery: () => count.queries++ });
  } finally {
    closeDatabase(db);
  }
}

async function readMonitorMeasured(count: { connections: number; queries: number }, workspaceId?: string): Promise<MonitorData> {
  const nowMs = Date.now();
  const core = await readCore(count, workspaceId);

  let root = process.cwd();
  let rulesVersion: string | null = null;
  let defaultMode = 'hybrid';
  let targetsCfg: { id: string; use: string; enabled: boolean; options?: Record<string, unknown> }[] = [];
  let rules: MRule[] = [];
  let ruleIdsCritical = new Set<string>();
  let mcp: MonitorData['mcp'] = [];
  let hooks: MonitorData['hooks'] = [];
  try {
    const catalog = readCatalog();
    root = catalog.root;
    rulesVersion = catalog.config.rulesVersion;
    defaultMode = catalog.config.defaults.contentMode;
    targetsCfg = catalog.config.targets;
    ruleIdsCritical = new Set(catalog.registry.rules.filter((rule) => rule.critical).map((rule) => rule.id));
    rules = catalog.registry.rules.map((rule) => ({
      id: rule.id,
      title: rule.title,
      activation: rule.activation,
      globs: rule.globs ?? [],
      scope: rule.scope,
      critical: rule.critical,
      locked: rule.locked,
      via: 'file',
    }));
    mcp = loadMcpServers(root).map((server) => ({
      id: server.id,
      transport: server.url ? 'http' : 'stdio',
      detail: server.url ?? [server.command, ...(server.args ?? [])].filter(Boolean).join(' '),
    }));
    hooks = loadHooks(root).map((hook) => ({ event: hook.event, command: hook.command }));
  } catch {
    // no registry reachable: pages show empty states
  }

  const flagOf = (p: string): DriftFlag => {
    if (p.includes('bootstrap')) return 'bootstrap';
    if (/mcp\.json$/.test(p)) return 'mcp';
    const base = path.basename(p).replace(/\.(mdc|md)$/, '');
    for (const id of ruleIdsCritical) if (base === id || base.endsWith(`-${id}`)) return 'critical';
    return 'generated';
  };

  const drift: MDrift[] = core.drift.map((row) => ({ ...row, flag: flagOf(row.path) }));
  const runs: MRun[] = core.runs;

  const repos: MRepo[] = core.workspaces.map((ws) => {
    const latest = runs.find((run) => run.workspaceId === ws.id);
    const pathMissing = !existsSync(ws.path);
    let status: RepoStatus = 'synced';
    if (ws.disabled) status = 'disabled';
    else if (ws.drift > 0) status = 'drift';
    else if (pathMissing || (latest && latest.result !== 'ok' && latest.result !== 'running')) status = 'error';
    else if (latest?.result === 'running') status = 'running';
    else if (!latest && ws.files === 0) status = 'disabled';
    return {
      id: ws.id,
      path: ws.path,
      displayPath: shorten(ws.path),
      delivery: ws.delivery,
      contentMode: ws.contentMode,
      status,
      drift: ws.drift,
      managed: ws.managed + ws.drift,
      skipped: ws.skipped,
      adapters: ws.adapters,
      rulesVersion: latest?.rulesVersion ?? null,
      lastMachine: latest?.machineId ?? null,
      lastSyncAt: latest?.startedAt ?? null,
      pathMissing,
      branch: pathMissing ? null : gitBranch(ws.path),
      disabled: ws.disabled,
      projectOnly: ws.projectOnly,
    };
  });
  const local = readLocalMachine();
  const ids = new Set(runs.map((run) => run.machineId));
  if (local) ids.add(local.machineId);
  const accVersion = pkgVersion(path.join(root, 'packages', 'cli', 'package.json'));
  const machines: MMachine[] = [...ids].map((id) => {
    const mine = runs.filter((run) => run.machineId === id);
    const current = local?.machineId === id;
    return {
      id,
      hostname: current ? local.hostname : id,
      platform: current ? local.platform : 'unknown',
      os: current ? `${type()} ${release()} · ${local.platform} · ${arch()}` : null,
      acc: current ? accVersion : null,
      node: current ? process.version.replace(/^v/, '') : null,
      current,
      firstSeen: mine.length ? (mine[mine.length - 1]?.startedAt ?? null) : null,
      lastSeen: mine[0]?.startedAt ?? null,
    };
  });
  machines.sort((a, b) => Number(b.current) - Number(a.current) || a.id.localeCompare(b.id));

  const targets: MTarget[] = targetsCfg.map((target) => {
    const stat = core.targets.find((item) => item.id === target.id);
    const dir = ADAPTER_DIR[target.id];
    return {
      id: target.id,
      use: target.use.startsWith('builtin:') ? 'builtin' : 'custom',
      enabled: target.enabled,
      mode: typeof target.options?.mode === 'string' ? target.options.mode : null,
      version: dir ? pkgVersion(path.join(root, 'packages', 'adapters', dir, 'package.json')) : null,
      workspaces: stat?.workspaces ?? 0,
      drift: stat?.drift ?? 0,
    };
  });

  return {
    nowMs,
    rulesVersion,
    defaultMode,
    criticalRules: rules.filter((rule) => rule.critical).length,
    repoIds: core.ids,
    repos,
    runs,
    driftFiles: core.driftFiles,
    drift,
    machines,
    targets,
    rules,
    mcp,
    hooks,
    local: local ? { machineId: local.machineId, hostname: local.hostname } : null,
  };
}

/** Mirrors dashboard.ts readRepo: a rule reaches the agent as a file in files mode, when critical or always-on, else through MCP. */
export function ruleVia(rule: MRule, contentMode: string): 'file' | 'mcp' {
  return contentMode === 'files' || rule.critical || rule.activation === 'always' ? 'file' : 'mcp';
}
