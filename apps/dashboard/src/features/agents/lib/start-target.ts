/** The workspace_id of a Global session (no repository): GLOBAL_WORKSPACE_ID of @acc/acp, kept here for the browser. */
export const GLOBAL_WORKSPACE = 'acc:global';

export const isGlobal = (id: string | null | undefined): boolean => id === GLOBAL_WORKSPACE;

export type WorkspaceMode = 'current' | 'worktree' | 'existing';

/** What the form knows about the chosen repository: the registered folder, its branch and its worktrees. */
export interface TargetDetails {
  path: string;
  shortPath: string;
  branch: string | null;
  worktrees: { path: string; shortPath: string; branch: string | null; main: boolean }[];
}

/** Where the session will run, for the line above Start. */
export type StartTarget =
  | { kind: 'global' }
  | { kind: 'worktree'; repo: string; branch: string; base: string }
  | { kind: 'in'; path: string; branch: string | null }
  | { kind: 'unknown' };

/**
 * The folder and branch a new session gets. `current` is the registered folder itself, which can be a linked worktree or a folder
 * inside one (`<repo>/.worktrees/acc-develop/packages/acc` on `develop`): never the repository's main checkout. `existing` is the
 * picked worktree. `worktree` is a new branch made from `base`.
 */
export function resolveStartTarget(input: {
  workspace: string;
  mode: WorkspaceMode;
  details: TargetDetails | null;
  folder?: string;
  branch?: string;
  base?: string;
}): StartTarget {
  if (isGlobal(input.workspace)) return { kind: 'global' };
  if (input.mode === 'worktree') return { kind: 'worktree', repo: input.workspace, branch: input.branch?.trim() ?? '', base: input.base ?? '' };
  const details = input.details;
  if (!details) return { kind: 'unknown' };
  if (input.mode === 'existing') {
    const tree = details.worktrees.find((w) => w.path === input.folder);
    return tree ? { kind: 'in', path: tree.shortPath, branch: tree.branch } : { kind: 'unknown' };
  }
  return { kind: 'in', path: details.shortPath, branch: details.branch };
}
