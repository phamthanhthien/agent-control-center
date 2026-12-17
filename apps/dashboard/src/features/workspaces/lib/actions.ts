import type { ActionResult } from '@/services/api/types';
import {
  failureMessage,
  getAddOptions,
  getBrowse,
  getMergePlan,
  getMergeTargets,
  getWorkspaceTools,
  postProjectOnly,
  postProjectOnlyPreview,
  postWorkspaceAdd,
  postWorkspaceDelete,
  postWorkspaceMerge,
  postWorkspaceSync,
  postWorkspaceTools,
  putWorkspaceEnabled,
} from '@/services/api/writes';

/*
 * The write actions and the payload types of apps/web (features/workspaces/server/*, lib/server/actions.ts), under the
 * same names so the ported views call them unchanged. Each action checks its input, sends one request to the local server
 * (services/api/writes.ts) and turns the answer into what the view shows. A refusal or a transport error comes back as
 * `ok: false` with the reason.
 */

type Failure = { ok: false; message: string };

const WORKSPACE_ID = /^[\w.@-]{1,120}$/;
const TOOL_ID = /^[a-z0-9-]{1,60}$/;

async function attempt<T>(work: () => Promise<T>, fallback: string): Promise<T | Failure> {
  try {
    return await work();
  } catch (error) {
    return { ok: false, message: failureMessage(error, fallback) };
  }
}

function badId(): Promise<Failure> {
  return Promise.resolve({ ok: false, message: 'Invalid workspace id' });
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

async function runSync(id: string, restore: boolean): Promise<ActionResult> {
  if (!WORKSPACE_ID.test(id)) return badId();
  return attempt(
    async () => {
      const result = await postWorkspaceSync(id, restore);
      return {
        ok: true,
        message: `${restore ? 'Restored' : 'Synced'} ${result.workspaceId}: ${result.files} managed files${result.drifted ? `, ${result.drifted} still drifting` : ''}.`,
      };
    },
    restore ? 'Restore failed' : 'Sync failed'
  );
}

export const syncWorkspace = (id: string): Promise<ActionResult> => runSync(id, false);
export const restoreWorkspace = (id: string): Promise<ActionResult> => runSync(id, true);

/** One level of the folder browser. Names only; limited to the home folder. */
export async function browseFolders(folder: string | null, showHidden: boolean): Promise<BrowseResult> {
  try {
    return await getBrowse<BrowseResult>(folder, showHidden === true);
  } catch (error) {
    return { ok: false, code: 'invalid', message: failureMessage(error, 'Could not list the folder') };
  }
}

/** Profiles, default delivery and the adapters the dialog shows. */
export const loadAddOptions = (): Promise<{ ok: true; options: AddOptions } | Failure> =>
  attempt(async () => ({ ok: true as const, options: await getAddOptions<AddOptions>() }), 'Could not read the options');

/** Register the repo and run the same sync as `acc sync <repo>`. */
export async function addWorkspaceAction(input: { path: string; delivery: AddDelivery; profile: string | null; tools?: string[] }): Promise<AddResult> {
  if (!input.path || input.path.length > 4096 || (input.tools && !input.tools.every((tool) => TOOL_ID.test(tool)))) {
    return { ok: false, code: 'invalid-path', message: 'The request is not valid' };
  }
  try {
    return await postWorkspaceAdd<AddResult>(input);
  } catch (error) {
    return { ok: false, code: 'sync-failed', message: failureMessage(error, 'Could not add the workspace') };
  }
}

/** Turn a workspace off (sync skips it, its files stay) or on again. */
export async function setWorkspaceEnabledAction(id: string, enabled: boolean): Promise<{ ok: boolean; message: string }> {
  if (!WORKSPACE_ID.test(id)) return badId();
  return attempt(async () => {
    await putWorkspaceEnabled(id, enabled === true);
    return { ok: true, message: enabled ? `Enabled ${id}` : `Disabled ${id}` };
  }, 'Could not change the workspace');
}

/** Remove ACC's files from the repo, take it out of the hooks and move its data to the trash for 30 days. */
export async function deleteWorkspaceAction(id: string): Promise<{ ok: boolean; message: string }> {
  if (!WORKSPACE_ID.test(id)) return badId();
  return attempt(async () => {
    const result = await postWorkspaceDelete(id);
    return {
      ok: true,
      message: `Deleted ${id}: ${result.removed} files cleaned${result.kept ? `, ${result.kept} edited by hand kept` : ''}. Data hidden until ${result.purgeAfter.slice(0, 10)}.`,
    };
  }, 'Could not delete the workspace');
}

/** Registry tools with their state for one workspace. */
export async function loadWorkspaceToolsAction(id: string): Promise<{ ok: true; tools: WorkspaceToolRow[] } | Failure> {
  if (!WORKSPACE_ID.test(id)) return badId();
  return attempt(async () => ({ ok: true as const, tools: await getWorkspaceTools<WorkspaceToolRow>(id) }), 'Could not read the tools');
}

/** Switch tools on or off for a workspace and sync it. Data is deleted only for the ids in `purge`. */
export async function saveWorkspaceToolsAction(id: string, input: { tools: string[]; purge: string[] }): Promise<{ ok: true; messages: string[] } | Failure> {
  if (!WORKSPACE_ID.test(id)) return badId();
  if (![...input.tools, ...input.purge].every((tool) => TOOL_ID.test(tool))) return { ok: false, message: 'Invalid tool id' };
  return attempt(
    async () => ({ ok: true as const, messages: (await postWorkspaceTools(id, input.tools, input.purge)).messages }),
    'Could not change the tools'
  );
}

/** What turning project-only mode on or off (or changing the kept items) would do: files per agent and tokens. Writes nothing. */
export async function previewProjectOnlyAction(workspaceId: string, next: ProjectOnlySetting): Promise<ProjectOnlyOutcome<{ preview: ProjectOnlyPreview }>> {
  if (!WORKSPACE_ID.test(workspaceId)) return badId();
  return attempt(
    async () => ({ ok: true as const, preview: await postProjectOnlyPreview<ProjectOnlyPreview>(workspaceId, next) }),
    'Could not preview the change'
  );
}

/** Store the mode and sync the workspace. The dialog calls this only after the owner confirmed the preview. */
export async function applyProjectOnlyAction(workspaceId: string, next: ProjectOnlySetting): Promise<ProjectOnlyOutcome<{ message: string }>> {
  if (!WORKSPACE_ID.test(workspaceId)) return badId();
  return attempt(async () => ({ ok: true as const, message: (await postProjectOnly(workspaceId, next)).message }), 'Could not change the mode');
}

/** Workspaces the old one can be merged into, the likely replacement first. */
export async function loadMergeTargetsAction(from: string): Promise<{ ok: true; targets: MergeTarget[] } | Failure> {
  if (!WORKSPACE_ID.test(from)) return badId();
  return attempt(async () => ({ ok: true as const, targets: await getMergeTargets<MergeTarget>(from) }), 'Could not read the workspaces');
}

/** What a merge would move, per category. Changes nothing. */
export async function planMergeAction(from: string, to: string): Promise<{ ok: true; plan: MergePlan; backupFolder: string } | Failure> {
  if (!WORKSPACE_ID.test(from) || !WORKSPACE_ID.test(to)) return badId();
  return attempt(async () => ({ ok: true as const, ...(await getMergePlan<MergePlan>(from, to)) }), 'Could not read the plan');
}

/** Back up the database, then move the picked categories. The same code as `acc workspace merge`. */
export async function mergeWorkspaceAction(input: MergeInput): Promise<{ ok: true; summary: MergeSummary } | Failure> {
  if (!WORKSPACE_ID.test(input.from) || !WORKSPACE_ID.test(input.to)) return badId();
  if (input.categories.length === 0 && !input.removeSource) return { ok: false, message: 'Pick at least one category' };
  return attempt(async () => ({ ok: true as const, summary: await postWorkspaceMerge<MergeSummary>(input) }), 'Could not merge the workspaces');
}
