import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { homedir } from 'node:os';
import { eq } from 'drizzle-orm';
import { closeDatabase, driftEvents, managedFiles, openDatabase, syncRuns, workspaces } from '@acc/db';

export interface SearchEntry {
  id: string;
  label: string;
  href: string;
  group: 'Navigate' | 'Repos' | 'Rules';
}

export interface RepoRow {
  id: string;
  path: string;
  delivery: string;
  contentMode: string;
  updatedAt: string;
  drift: number;
  managed: number;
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
  const file = path.join(process.env.ACC_HOME ?? path.join(homedir(), '.acc'), 'acc.db');
  if (!existsSync(file)) return { repos: [], runs: [], events: [] };
  const db = openDatabase(file);
  const repoRows = await db.select().from(workspaces);
  const files = await db.select().from(managedFiles);
  const runs = await db.select().from(syncRuns);
  const events = await db.select().from(driftEvents);
  closeDatabase(db);
  const repos = repoRows.map((repo) => {
    const owned = files.filter((item) => item.workspaceId === repo.id);
    return {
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
}

export async function searchEntries(): Promise<SearchEntry[]> {
  const data = await readDashboard();
  const nav: SearchEntry[] = [
    { id: 'overview', label: 'Overview', href: '/', group: 'Navigate' },
    { id: 'workspaces', label: 'Workspaces', href: '/workspaces', group: 'Navigate' },
    { id: 'drift', label: 'Workspaces › Drift', href: '/workspaces?tab=drift', group: 'Navigate' },
    { id: 'machines', label: 'Machines', href: '/machines', group: 'Navigate' },
    { id: 'activity', label: 'Activity', href: '/activity', group: 'Navigate' },
  ];
  const repos = data.repos.map((repo) => ({ id: repo.id, label: repo.id, href: `/workspaces/${repo.id}`, group: 'Repos' as const }));
  let rules: SearchEntry[] = [];
  try {
    rules = listRules(process.cwd()).map((rule) => ({ id: rule.id, label: rule.title, href: `/registry#${rule.id}`, group: 'Rules' as const }));
  } catch {
    rules = [];
  }
  return [...nav, ...repos, ...rules];
}

function listRules(root: string): { id: string; title: string; activation: string; critical: boolean; locked: boolean }[] {
  const dir = path.join(root, 'registry', 'rules');
  if (!existsSync(dir)) return [];
  const files: string[] = [];
  const walk = (current: string) => {
    for (const entry of readdirSync(current)) {
      const full = path.join(current, entry);
      if (statSync(full).isDirectory()) walk(full);
      else if (entry.endsWith('.md')) files.push(full);
    }
  };
  walk(dir);
  return files.flatMap((file) => {
    const text = readFileSync(file, 'utf8');
    const id = /^id:\s*(\S+)/m.exec(text)?.[1];
    const title = /^title:\s*(.+)$/m.exec(text)?.[1]?.trim();
    const activation = /^activation:\s*(\S+)/m.exec(text)?.[1] ?? 'always';
    const critical = /^critical:\s*true/m.test(text);
    const locked = /^locked:\s*true/m.test(text);
    return id && title ? [{ id, title, activation, critical, locked }] : [];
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
