import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { homedir } from 'node:os';
import { eq } from 'drizzle-orm';
import { closeDatabase, managedFiles, openDatabase, syncRuns, workspaces } from '@acc/db';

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

export interface DashboardData {
  repos: RepoRow[];
  runs: { id: string; workspaceId: string; result: string; finishedAt: string | null }[];
}

export async function readDashboard(): Promise<DashboardData> {
  const file = path.join(process.env.ACC_HOME ?? path.join(homedir(), '.acc'), 'acc.db');
  if (!existsSync(file)) return { repos: [], runs: [] };
  const db = openDatabase(file);
  const repoRows = await db.select().from(workspaces);
  const files = await db.select().from(managedFiles);
  const runs = await db.select().from(syncRuns);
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
    runs: runs.map((run) => ({ id: run.id, workspaceId: run.workspaceId, result: run.result, finishedAt: run.finishedAt })),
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

function listRules(root: string): { id: string; title: string }[] {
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
    return id && title ? [{ id, title }] : [];
  });
}

export async function readRepo(id: string): Promise<{ repo: RepoRow; files: { path: string; status: string; hash: string; targetId: string }[] } | null> {
  const data = await readDashboard();
  const repo = data.repos.find((item) => item.id === id);
  if (!repo) return null;
  const file = path.join(process.env.ACC_HOME ?? path.join(homedir(), '.acc'), 'acc.db');
  const db = openDatabase(file);
  const files = await db.select().from(managedFiles).where(eq(managedFiles.workspaceId, id));
  closeDatabase(db);
  return {
    repo,
    files: files.map((item) => ({ path: item.path, status: item.status, hash: item.hash, targetId: item.targetId })),
  };
}
