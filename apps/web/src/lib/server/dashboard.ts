import 'server-only';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { homedir } from 'node:os';
import { eq } from 'drizzle-orm';
import { acpEnabled, resolveAccRoot } from '@acc/cli';
import { loadRegistry } from '@acc/core';
import { closeDatabase, driftEvents, managedFiles, openDatabase, syncRuns, workspaces } from '@acc/db';
import { readEnabledTargetIds } from './enabled-agents';
import { measureDashboardRead } from './dashboard-measurement';
import { measureRulesScan } from './rules-scan-measurement';
import { measureSearchRead } from './search-measurement';
import { recentSessionEntries } from './sessions';
import { readSidebarUsage, type SidebarUsage } from './usage';

/** One ⌘K row (shell.js PAL): group key, icon, label, href, meta. */
export interface SearchEntry {
  group: 'k_page' | 'k_rule' | 'k_skill' | 'k_prompt' | 'k_agent' | 'k_ws' | 'k_session';
  icon: 'home' | 'messages' | 'folder' | 'gitcompare' | 'settings' | 'laptop' | 'book' | 'wand' | 'term' | 'bot';
  label: string;
  href: string;
  meta: string;
}

export interface RepoRow {
  id: string;
  path: string;
  delivery: string;
  contentMode: string;
  updatedAt: string;
  drift: number;
  managed: number;
  adapters: string[];
  rulesVersion: string | null;
  lastMachine: string | null;
  lastSyncAt: string | null;
}

export interface RunRow {
  id: string;
  workspaceId: string;
  machineId: string;
  rulesVersion: string;
  result: string;
  startedAt: string;
  finishedAt: string | null;
}

export interface RuleInfo {
  id: string;
  title: string;
  activation: string;
  critical: boolean;
  locked: boolean;
  via: 'file' | 'mcp';
}

export interface DriftEventRow {
  id: string;
  workspaceId: string;
  path: string;
  detectedBy: string;
  resolvedAt: string | null;
}

export interface DashboardData {
  repos: RepoRow[];
  runs: RunRow[];
  events: DriftEventRow[];
}

export async function readDashboard(): Promise<DashboardData> {
  return measureDashboardRead(async (count) => {
    const file = path.join(process.env.ACC_HOME ?? path.join(homedir(), '.acc'), 'acc.db');
    if (!existsSync(file)) return { repos: [], runs: [], events: [] };
    const db = openDatabase(file);
    count.connections++;
    count.queries++;
    const repoRows = await db.select().from(workspaces);
    count.queries++;
    const files = await db.select().from(managedFiles);
    count.queries++;
    const runs = await db.select().from(syncRuns);
    count.queries++;
    const events = await db.select().from(driftEvents);
    closeDatabase(db);
    const repos = repoRows.map((repo) => {
      const owned = files.filter((item) => item.workspaceId === repo.id);
      const latest = runs.filter((run) => run.workspaceId === repo.id).sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0];
      return {
        adapters: [...new Set(owned.map((item) => item.targetId))].sort(),
        rulesVersion: latest?.rulesVersion ?? null,
        lastMachine: latest?.machineId ?? null,
        lastSyncAt: latest?.startedAt ?? null,
        id: repo.id,
        path: repo.path,
        delivery: repo.delivery,
        contentMode: repo.contentMode,
        updatedAt: repo.updatedAt,
        drift: owned.filter((item) => item.status === 'drift').length,
        managed: owned.filter((item) => item.status === 'managed').length,
      };
    });
    return {
      repos,
      runs: runs.map((run) => ({
        id: run.id,
        workspaceId: run.workspaceId,
        machineId: run.machineId,
        rulesVersion: run.rulesVersion,
        result: run.result,
        startedAt: run.startedAt,
        finishedAt: run.finishedAt,
      })),
      events: events.map((event) => ({
        id: event.id,
        workspaceId: event.workspaceId,
        path: event.path,
        detectedBy: event.detectedBy,
        resolvedAt: event.resolvedAt,
      })),
    };
  });
}

export async function searchEntries(): Promise<SearchEntry[]> {
  return measureSearchRead(async (count) => {
    const data = await readDashboard();
    const drift = data.repos.reduce((sum, repo) => sum + repo.drift, 0);
    const pages: SearchEntry[] = [
      { group: 'k_page', icon: 'home', label: 'nav_overview', href: '/', meta: '' },
      { group: 'k_page', icon: 'messages', label: 'nav_sessions', href: '/sessions', meta: '' },
      { group: 'k_page', icon: 'messages', label: 'page_threads', href: '/threads', meta: '' },
      { group: 'k_page', icon: 'folder', label: 'nav_workspaces', href: '/workspaces', meta: '' },
      { group: 'k_page', icon: 'gitcompare', label: 'pal_drift', href: '/workspaces#drift', meta: drift ? `${drift} open` : '' },
      { group: 'k_page', icon: 'book', label: 'pal_rules', href: '/library/rules', meta: '' },
      { group: 'k_page', icon: 'wand', label: 'pal_skills', href: '/library/skills', meta: '' },
      { group: 'k_page', icon: 'settings', label: 'pal_health', href: '/settings/health', meta: '' },
      { group: 'k_page', icon: 'settings', label: 'pal_display', href: '/settings/display', meta: '' },
      { group: 'k_page', icon: 'laptop', label: 'set_machines', href: '/settings/machines', meta: '' },
    ];
    let registry: SearchEntry[] = [];
    try {
      count.registryAttempts++;
      const reg = loadRegistry(resolveAccRoot(process.cwd()));
      registry = [
        ...reg.rules.map((rule) => ({
          group: 'k_rule' as const,
          icon: 'book' as const,
          label: rule.id,
          href: `/library/rules/${encodeURIComponent(rule.id)}`,
          meta: [rule.activation, rule.locked ? 'locked' : '', rule.critical ? 'critical' : ''].filter(Boolean).join(' · '),
        })),
        ...reg.skills.map((skill) => ({
          group: 'k_skill' as const,
          icon: 'wand' as const,
          label: skill.name,
          href: `/library/skills/${encodeURIComponent(skill.name)}`,
          meta: skill.invocation,
        })),
        ...reg.prompts.map((prompt) => ({
          group: 'k_prompt' as const,
          icon: 'term' as const,
          label: prompt.id,
          href: `/library/prompts#${prompt.id}`,
          meta: `/acc:${prompt.id}`,
        })),
        ...reg.agents.map((agent) => ({
          group: 'k_agent' as const,
          icon: 'bot' as const,
          label: agent.name,
          href: `/library/agents#${agent.name}`,
          meta: 'subagent',
        })),
      ];
    } catch {
      count.registryFailures++;
      registry = [];
    }
    const repos = data.repos.map((repo) => ({
      group: 'k_ws' as const,
      icon: 'folder' as const,
      label: repo.id,
      href: `/workspaces/${encodeURIComponent(repo.id)}`,
      meta: repo.drift > 0 ? `drift ${repo.drift}` : 'synced',
    }));
    const sessions = (await recentSessionEntries(5)).map((session) => ({
      group: 'k_session' as const,
      icon: 'messages' as const,
      label: session.id,
      href: `/sessions/${encodeURIComponent(session.id)}`,
      meta: session.tool,
    }));
    return [...pages, ...sessions, ...registry, ...repos];
  });
}

function listRules(root: string): { id: string; title: string; activation: string; critical: boolean; locked: boolean }[] {
  return measureRulesScan((count) => {
    const dir = path.join(root, 'registry', 'rules');
    if (!existsSync(dir)) return [];
    const files: string[] = [];
    const walk = (current: string) => {
      count.directories++;
      for (const entry of readdirSync(current)) {
        const full = path.join(current, entry);
        if (statSync(full).isDirectory()) walk(full);
        else if (entry.endsWith('.md')) files.push(full);
      }
    };
    walk(dir);
    return files.flatMap((file) => {
      count.filesRead++;
      const text = readFileSync(file, 'utf8');
      const id = /^id:\s*(\S+)/m.exec(text)?.[1];
      const title = /^title:\s*(.+)$/m.exec(text)?.[1]?.trim();
      const activation = /^activation:\s*(\S+)/m.exec(text)?.[1] ?? 'always';
      const critical = /^critical:\s*true/m.test(text);
      const locked = /^locked:\s*true/m.test(text);
      return id && title ? [{ id, title, activation, critical, locked }] : [];
    });
  });
}

export function readTargets(root: string): string[] {
  const file = path.join(root, 'acc.config.yaml');
  if (!existsSync(file)) return [];
  const lines = readFileSync(file, 'utf8').split('\n');
  const ids: string[] = [];
  let inTargets = false;
  let current = '';
  let enabled = true;
  const flush = () => {
    if (current && enabled) ids.push(current);
    current = '';
    enabled = true;
  };
  for (const line of lines) {
    if (/^targets:/.test(line)) {
      inTargets = true;
      continue;
    }
    if (inTargets && /^[A-Za-z]/.test(line)) {
      flush();
      break;
    }
    if (!inTargets) continue;
    const id = /id:\s*([A-Za-z0-9-]+)/.exec(line);
    if (id?.[1]) {
      flush();
      current = id[1];
    }
    if (/enabled:\s*false/.test(line)) enabled = false;
  }
  flush();
  return ids;
}

export function readLocalMachine(): { machineId: string; hostname: string; platform: string } | null {
  const file = path.join(process.env.ACC_HOME ?? path.join(homedir(), '.acc'), 'machine.yaml');
  if (!existsSync(file)) return null;
  const text = readFileSync(file, 'utf8');
  const machineId = /^machineId:\s*(\S+)/m.exec(text)?.[1];
  if (!machineId) return null;
  return {
    machineId,
    hostname: /^hostname:\s*(.+)$/m.exec(text)?.[1]?.trim() ?? machineId,
    platform: /^platform:\s*(\S+)/m.exec(text)?.[1] ?? 'unknown',
  };
}

export async function readRepo(id: string): Promise<{
  repo: RepoRow;
  files: { path: string; status: string; hash: string; targetId: string }[];
  rules: RuleInfo[];
  targets: string[];
  runs: RunRow[];
  events: DriftEventRow[];
} | null> {
  const data = await readDashboard();
  const repo = data.repos.find((item) => item.id === id);
  if (!repo) return null;
  const file = path.join(process.env.ACC_HOME ?? path.join(homedir(), '.acc'), 'acc.db');
  const db = openDatabase(file);
  const files = await db.select().from(managedFiles).where(eq(managedFiles.workspaceId, id));
  closeDatabase(db);
  const rules = listRules(process.cwd()).map((rule) => ({
    ...rule,
    via: repo.contentMode === 'files' || rule.critical || rule.activation === 'always' ? ('file' as const) : ('mcp' as const),
  }));
  return {
    repo,
    files: files.map((item) => ({ path: item.path, status: item.status, hash: item.hash, targetId: item.targetId })),
    rules,
    targets: readTargets(process.cwd()),
    runs: data.runs.filter((run) => run.workspaceId === id),
    events: data.events.filter((event) => event.workspaceId === id),
  };
}

/** Data the shell needs on every page: open drift count, detected machines, registry rules version. */
export async function readShellData(): Promise<{
  driftCount: number;
  machines: { id: string; platform: string; current: boolean }[];
  rulesVersion: string | null;
  workspaceIds: string[];
  machineNames: string[];
  acp: boolean;
  enabledTargets: string[];
  usage: SidebarUsage;
}> {
  const [data, usage] = await Promise.all([readDashboard(), readSidebarUsage()]);
  const local = readLocalMachine();
  const ids = new Set(data.runs.map((run) => run.machineId));
  if (local) ids.add(local.machineId);
  const machines = [...ids].map((id) => ({ id, platform: local?.machineId === id ? local.platform : 'unknown', current: local?.machineId === id }));
  machines.sort((a, b) => Number(b.current) - Number(a.current) || a.id.localeCompare(b.id));
  let rulesVersion: string | null = null;
  try {
    const config = path.join(resolveAccRoot(process.cwd()), 'acc.config.yaml');
    rulesVersion = /^rulesVersion:\s*(\S+)/m.exec(readFileSync(config, 'utf8'))?.[1] ?? null;
  } catch {
    rulesVersion = null;
  }
  return {
    driftCount: data.repos.reduce((sum, repo) => sum + repo.drift, 0),
    machines,
    rulesVersion,
    workspaceIds: data.repos.map((repo) => repo.id),
    machineNames: [...ids, ...(local && local.hostname !== local.machineId ? [local.hostname, local.hostname.replace(/\.local$/, '')] : [])],
    acp: acpEnabled(),
    enabledTargets: readEnabledTargetIds(),
    usage,
  };
}
