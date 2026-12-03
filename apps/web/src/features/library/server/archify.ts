import 'server-only';
import { homedir } from 'node:os';
import path from 'node:path';
import { listArchify, listWorkspaces, type ArchifyListing } from '@acc/cli';

export interface ArchifyPageData extends ArchifyListing {
  cacheDir: string;
}

/** What is built under `<ACC_HOME>/archify/repos/` for each registered workspace, and the overview. */
export async function readArchifyPage(): Promise<ArchifyPageData> {
  const home = process.env.ACC_HOME ?? path.join(homedir(), '.acc');
  const workspaces = (await listWorkspaces()).map((item) => ({ id: item.id, path: item.path })).sort((a, b) => a.id.localeCompare(b.id));
  return { ...listArchify(home, workspaces), cacheDir: path.join(home, 'archify', 'repos') };
}
