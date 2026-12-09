import 'server-only';
import { homedir } from 'node:os';
import { listBranches, listWorktrees, pathKey, repoInfo, sharedAcpManager } from '@acc/acp';
import { listWorkspaces } from '@acc/cli';
import { shortPath } from '@/features/console/lib/short-path';

/* What the new-session form shows once a repository is chosen: its state, its branches and its worktrees. */

export interface RepoWorktree {
  path: string;
  shortPath: string;
  branch: string | null;
  /** The main checkout of the repository, not a linked worktree. */
  main: boolean;
  /** Live sessions that run in this folder now. */
  live: number;
  /** Uncommitted files in this folder. */
  dirty: number;
}

export interface RepoDetails {
  id: string;
  path: string;
  shortPath: string;
  isRepo: boolean;
  branch: string | null;
  dirty: number;
  ahead: number | null;
  behind: number | null;
  upstream: string | null;
  branches: string[];
  worktrees: RepoWorktree[];
  /** Live sessions in the main checkout. Greater than 0: a second session there could clash with it. */
  liveHere: number;
}

export async function readRepoDetails(workspaceId: string): Promise<RepoDetails | null> {
  const workspace = (await listWorkspaces()).find((item) => item.id === workspaceId);
  if (!workspace) return null;
  const live = new Map<string, number>();
  for (const host of sharedAcpManager()
    .list()
    .filter((item) => item.kind === 'main'))
    live.set(pathKey(host.cwd), (live.get(pathKey(host.cwd)) ?? 0) + 1);
  const [info, branches, trees] = await Promise.all([repoInfo(workspace.path), listBranches(workspace.path), listWorktrees(workspace.path)]);
  const home = homedir();
  const worktrees = await Promise.all(
    trees.map(async (tree) => ({
      path: tree.path,
      shortPath: shortPath(tree.path, home),
      branch: tree.branch,
      main: tree.main,
      live: live.get(pathKey(tree.path)) ?? 0,
      dirty: tree.main ? info.dirty : (await repoInfo(tree.path)).dirty,
    }))
  );
  return {
    id: workspace.id,
    path: workspace.path,
    shortPath: shortPath(workspace.path, home),
    isRepo: info.isRepo,
    branch: info.branch,
    dirty: info.dirty,
    ahead: info.ahead,
    behind: info.behind,
    upstream: info.upstream,
    branches,
    worktrees,
    liveHere: live.get(pathKey(workspace.path)) ?? 0,
  };
}
