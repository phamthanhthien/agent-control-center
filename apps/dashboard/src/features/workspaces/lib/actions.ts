/* eslint-disable @typescript-eslint/no-unused-vars -- the stubs keep the signatures of the apps/web actions */
import type { ActionResult } from '@/services/api/types';

/*
 * The write actions and the payload types of apps/web (features/workspaces/server/*, lib/server/actions.ts), under the
 * same names so the ported views call them unchanged. @acc/server has no workspace write route yet (its workspace routes
 * are reads), so each action answers `ok: false` with the CLI command that does the same. Wire an action to its route
 * here when one exists.
 */

const UNAVAILABLE = 'This change is not available in this dashboard yet. Use the acc CLI or the legacy dashboard.';

type Failure = { ok: false; message: string };

function unavailable(command?: string): Promise<Failure> {
  return Promise.resolve({ ok: false, message: command ? `${UNAVAILABLE} Run: ${command}` : UNAVAILABLE });
}

/* ---- Shared shapes (packages/cli, packages/core and packages/db), as the views read them. ---- */

export const MERGE_CATEGORIES = ['memories', 'profile', 'handoffs', 'sessions', 'drift', 'history', 'switches', 'speckit'] as const;
export type MergeCategory = (typeof MERGE_CATEGORIES)[number];
export const MERGE_CONFLICT_KEYS = ['profile', 'content', 'memory-settings', 'handoff-settings', 'tools', 'switches', 'spec-flow'] as const;
export type MergeConflictKey = (typeof MERGE_CONFLICT_KEYS)[number];

export interface MergePlan {
  from: string;
  to: string;
  fromPath: string;
  toPath: string;
  categories: { id: MergeCategory; count: number; detail: Record<string, number> }[];
  conflicts: { key: MergeConflictKey; category: MergeCategory; count: number }[];
  dropped: { table: string; rows: number; reason: string }[];
  pathRewrite: { from: string; to: string };
}

export interface MergeTarget {
  id: string;
  path: string;
  pathMissing: boolean;
  disabled: boolean;
  suggestion: 'remote' | 'name' | null;
}

export interface MergeInput {
  from: string;
  to: string;
  categories: MergeCategory[];
  /** Conflicts settled in favour of the old workspace. */
  useSource: MergeConflictKey[];
  disableSource: boolean;
  removeSource: boolean;
}

export interface MergeSummary {
  moved: Record<string, number>;
  folded: number;
  rewritten: number;
  backup: string | null;
  disabledSource: boolean;
  removed: boolean;
  purgeAfter: string | null;
}

export interface KeepItem {
  kind: 'rule' | 'skill' | 'prompt' | 'memory';
  id: string;
}

export interface KeepOption {
  kind: KeepItem['kind'];
  id: string;
  title: string;
  /** The memory is pinned (memories only). */
  pinned?: boolean;
}

export interface ProjectOnlySetting {
  on: boolean;
  keep: KeepItem[];
}

export interface ProjectOnlyView {
  setting: ProjectOnlySetting;
  /** Global items the picker lists. */
  options: KeepOption[];
}

export interface ProjectOnlyPreview {
  workspaceId: string;
  current: ProjectOnlySetting;
  next: ProjectOnlySetting;
  /** Per agent: the tokens ACC puts into its context now and after the change. */
  agents: { agentId: string; before: number; after: number }[];
  files: { path: string; targetId: string; change: 'remove' | 'add' | 'clean' | 'kept-modified' }[];
}

export type ProjectOnlyOutcome<T = unknown> = ({ ok: true } & T) | { ok: false; message: string };

export interface WorkspaceToolRow {
  id: string;
  name: string;
  description: string;
  pinned: string;
  default: boolean;
  /** On for this workspace (a stored choice, else the registry default). */
  enabled: boolean;
  /** Version found on this machine, null when not installed. */
  installed: string | null;
  problems: string[];
  /** The tool keeps data in the repo that is deleted only on request. */
  hasData: boolean;
}

/* ---- Add workspace ---- */

export type AddDelivery = 'local' | 'commit';
export type FolderProblem = 'not-git' | 'outside-home' | 'bad-id' | 'registered' | 'id-taken';
export type BrowseErrorCode = 'invalid' | 'not-found' | 'not-dir' | 'outside-home';

export interface AddOptions {
  /** Profile ids from `profiles:` of machine.yaml (and acc.config.yaml). Empty hides the field. */
  profiles: string[];
  defaultDelivery: AddDelivery;
  /** Adapters that `acc sync` writes for every repo. They are machine-wide, so the dialog lists them read-only. */
  targets: { id: string; enabled: boolean }[];
  /** Registry tools with their default state; the dialog shows one checkbox each. */
  tools: Pick<WorkspaceToolRow, 'id' | 'name' | 'description' | 'default' | 'pinned' | 'installed'>[];
  home: string;
}

export type AddFailure = 'invalid-path' | 'outside-home' | 'bad-profile' | FolderProblem | 'sync-failed';

export type AddResult =
  | {
      ok: true;
      id: string;
      path: string;
      delivery: AddDelivery;
      profile: string | null;
      written: number;
      trackedSkipped: number;
      files: { path: string; status: string }[];
      /** What happened to each tool: installed, skipped (needs uv), failed. */
      tools: { id: string; enabled: boolean; message: string | null }[];
    }
  | { ok: false; code: AddFailure; message: string; id?: string | null; otherId?: string | null; otherPath?: string | null };

export interface FolderEntry {
  name: string;
  /** Real path of the folder (symlinks resolved), so the next listing starts where this one points. */
  path: string;
  /** Top folder of the git repository this folder is in, or null. */
  gitRoot: string | null;
  /** True when this folder is itself the top of a repository. */
  isRepoRoot: boolean;
  /** Workspace id when the repository is already registered. */
  registeredId: string | null;
}

export interface RepoCheck {
  /** Repository root the folder resolves to, or null for a folder that is not in a repo. */
  root: string | null;
  /** Workspace id that would be used: the folder name of the root. */
  id: string | null;
  problem: FolderProblem | null;
  /** The id (or the path) of the workspace in the way, for `registered` and `id-taken`. */
  otherId: string | null;
  otherPath: string | null;
}

export interface FolderListing {
  ok: true;
  path: string;
  home: string;
  crumbs: { name: string; path: string }[];
  parent: string | null;
  entries: FolderEntry[];
  truncated: boolean;
  current: RepoCheck;
}

export interface BrowseError {
  ok: false;
  code: BrowseErrorCode;
  message: string;
}

export type BrowseResult = FolderListing | BrowseError;

/* ---- Actions ---- */

export const syncWorkspace = (id: string): Promise<ActionResult> => unavailable(`acc sync ${id}`);
export const restoreWorkspace = (id: string): Promise<ActionResult> => unavailable(`acc sync ${id} --restore`);

export const browseFolders = (_folder: string | null, _showHidden: boolean): Promise<BrowseResult> =>
  Promise.resolve({ ok: false, code: 'invalid', message: UNAVAILABLE });
export const loadAddOptions = (): Promise<{ ok: true; options: AddOptions } | { ok: false; message: string }> => unavailable('acc workspace add <path>');
export const addWorkspaceAction = (_input: { path: string; delivery: AddDelivery; profile: string | null; tools?: string[] }): Promise<AddResult> =>
  Promise.resolve({ ok: false, code: 'invalid-path', message: `${UNAVAILABLE} Run: acc workspace add <path>` });
export const setWorkspaceEnabledAction = (id: string, enabled: boolean): Promise<{ ok: boolean; message: string }> =>
  unavailable(`acc workspace ${enabled ? 'enable' : 'disable'} ${id}`);
export const deleteWorkspaceAction = (id: string): Promise<{ ok: boolean; message: string }> => unavailable(`acc workspace remove ${id}`);
export const loadWorkspaceToolsAction = (_id: string): Promise<{ ok: true; tools: WorkspaceToolRow[] } | { ok: false; message: string }> => unavailable();
export const saveWorkspaceToolsAction = (_id: string, _input: { tools: string[]; purge: string[] }): Promise<{ ok: true; messages: string[] } | Failure> =>
  unavailable();
export const previewProjectOnlyAction = (_workspaceId: string, _next: ProjectOnlySetting): Promise<ProjectOnlyOutcome<{ preview: ProjectOnlyPreview }>> =>
  unavailable();
export const applyProjectOnlyAction = (_workspaceId: string, _next: ProjectOnlySetting): Promise<ProjectOnlyOutcome<{ message: string }>> => unavailable();

export const loadMergeTargetsAction = (_from: string): Promise<{ ok: true; targets: MergeTarget[] } | Failure> => unavailable();
export const planMergeAction = (_from: string, _to: string): Promise<{ ok: true; plan: MergePlan; backupFolder: string } | Failure> => unavailable();
export const mergeWorkspaceAction = (_input: MergeInput): Promise<{ ok: true; summary: MergeSummary } | Failure> => unavailable();
