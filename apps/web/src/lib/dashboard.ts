import { existsSync } from 'node:fs';
import path from 'node:path';
import { homedir } from 'node:os';
import { eq } from 'drizzle-orm';
import { closeDatabase, managedFiles, openDatabase, syncRuns, workspaces } from '@acc/db';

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
