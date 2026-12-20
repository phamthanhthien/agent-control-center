import type { HomeAddPreview, HomePullPreview, WorkspaceHomeView } from '@acc/server-client/browser';
import { ApiError, api, unwrap } from './client';

/*
 * The Memory, Workspaces and Settings writes of the local server (and the reads their dialogs need). The write routes read
 * their JSON body themselves, so the URL comes from the typed client and the body is sent with fetch. A route answers
 * `{ status: 'ok', ...payload }`, or `{ status: 'failed', message }` (200) when the service refused: that becomes a
 * WriteRefused, so every caller handles a refusal and a transport error the same way.
 */

/** The server refused the change and said why (`status: 'failed'`). */
export class WriteRefused extends ApiError {
  constructor(message: string) {
    super(200, 'failed', message);
    this.name = 'WriteRefused';
  }
}

type Answer = { status?: string; message?: string } & Record<string, unknown>;

async function send<T extends object>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: URL, body?: unknown): Promise<T> {
  const answer = await unwrap<Answer>(
    fetch(url, {
      method,
      headers: { accept: 'application/json', 'x-acc-request': '1', ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  );
  if (answer.status === 'failed') throw new WriteRefused(typeof answer.message === 'string' ? answer.message : 'Action failed');
  // Only the payload: `status` is the envelope, not part of what the caller asked for.
  const payload: Record<string, unknown> = { ...answer };
  delete payload.status;
  return payload as T;
}

const v1 = () => api().api.v1;

/* ---- Settings ---- */

export interface BudgetLimits {
  rules: number;
  skills: number;
  total: number;
  bundleSkills: number;
}

/** PUT /api/v1/budget/thresholds */
export const putBudgetLimits = (limits: BudgetLimits) => send('PUT', v1().budget.thresholds.$url(), limits);
/** DELETE /api/v1/budget/thresholds: back to the defaults. */
export const deleteBudgetLimits = () => send('DELETE', v1().budget.thresholds.$url());

export type SettingChange =
  | { op: 'handoff-switch'; workspaceId: string; key: 'enabled' | 'inject'; value: 'on' | 'off' | 'inherit' }
  | { op: 'handoff-summarizer'; value: 'inherit' | 'cursor' | 'off' };

/** POST /api/v1/settings: a handoff switch or the handoff summary tool. */
export const postSetting = (change: SettingChange) => send('POST', v1().settings.$url(), change);

/* ---- Memory ---- */

export type MemorySwitchKey = 'enabled' | 'inject' | 'confirmed_only' | 'vectors';
export type MemoryValueKey = 'llm_provider' | 'daily_llm_limit' | 'auto_review' | 'review_daily_limit';

/** PUT /api/v1/memory/switch (`*` is every repo). */
export const putMemorySwitch = (workspace: string, key: MemorySwitchKey, on: boolean) => send('PUT', v1().memory.switch.$url(), { workspace, key, on });
/** PUT /api/v1/memory/setting (`null` clears the override). */
export const putMemorySetting = (workspace: string, key: MemoryValueKey, value: string | number | null) =>
  send('PUT', v1().memory.setting.$url(), { workspace, key, value });
/** POST /api/v1/memory/bulk: one action on 1 to 200 memories. */
export const postMemoryBulk = (op: string, ids: string[]) => send<{ count: number }>('POST', v1().memory.bulk.$url(), { op, ids });
/** POST /api/v1/memory/item: add, edit, merge, restore-version, resolve-conflict or profile. */
export const postMemoryItem = <R extends object>(change: { op: string } & Record<string, unknown>) =>
  send<{ result: R }>('POST', v1().memory.item.$url(), change).then((answer) => answer.result);
/** POST /api/v1/memory/maintenance: purge, scan-graph, dismiss-promotion or apply-review. */
export const postMemoryMaintenance = <R extends object>(change: { op: string; id?: string }) =>
  send<{ result: R }>('POST', v1().memory.maintenance.$url(), change).then((answer) => answer.result);
/** POST /api/v1/memory/import: plan (preview) or plan and write (commit) an import file. */
export const postMemoryImport = <T extends object>(input: { mode: 'preview' | 'commit' } & Record<string, unknown>) =>
  send<T>('POST', v1().memory.import.$url(), input);
/** POST /api/v1/memory/promote: write a switched-off rule or skill draft from a memory. */
export const postMemoryPromote = (id: string, kind: 'rule' | 'skill') => send<{ path: string }>('POST', v1().memory.promote.$url(), { id, kind });
/** POST /api/v1/memory/unassigned: register the repo around a folder of imported sessions. */
export const postRegisterFolder = <T extends object>(folder: string) => send<T>('POST', v1().memory.unassigned.$url(), { folder });
/** POST /api/v1/memory/review: one LLM review call. */
export const postReviewStep = <T extends object>(input: { workspace?: string; again?: boolean; startedAt?: string }) =>
  send<T>('POST', v1().memory.review.$url(), input);

/* ---- Workspaces ---- */

const workspace = () => v1().workspaces;

/** PUT /api/v1/workspaces/enabled */
export const putWorkspaceEnabled = (id: string, enabled: boolean) => send('PUT', workspace().enabled.$url(), { id, enabled });
/** POST /api/v1/workspaces/sync: `acc sync`, or `--restore` for drifted files. */
export const postWorkspaceSync = (id: string, restore: boolean) =>
  send<{ workspaceId: string; files: number; drifted: number }>('POST', workspace().sync.$url(), { id, restore });
/** POST /api/v1/workspaces/delete */
export const postWorkspaceDelete = (id: string) => send<{ removed: number; kept: number; purgeAfter: string }>('POST', workspace().delete.$url(), { id });
/** GET /api/v1/workspaces/:id/tools */
export const getWorkspaceTools = <T>(id: string) =>
  send<{ tools: T[] }>('GET', workspace()[':id'].tools.$url({ param: { id } })).then((answer) => answer.tools);
/** POST /api/v1/workspaces/tools: switch tools and sync; data is deleted only for `purge`. */
export const postWorkspaceTools = (id: string, tools: string[], purge: string[]) =>
  send<{ messages: string[] }>('POST', workspace().tools.$url(), { id, tools, purge });
/** GET /api/v1/workspaces/:id/project-only */
export const getProjectOnlyView = <T>(id: string) =>
  send<{ view: T }>('GET', workspace()[':id']['project-only'].$url({ param: { id } })).then((answer) => answer.view);
/** POST /api/v1/workspaces/project-only/preview: what a change would do. Writes nothing. */
export const postProjectOnlyPreview = <T>(id: string, next: { on: boolean; keep: { kind: string; id: string }[] }) =>
  send<{ preview: T }>('POST', workspace()['project-only'].preview.$url(), { id, ...next }).then((answer) => answer.preview);
/** POST /api/v1/workspaces/project-only: store the mode and sync. */
export const postProjectOnly = (id: string, next: { on: boolean; keep: { kind: string; id: string }[] }) =>
  send<{ message: string }>('POST', workspace()['project-only'].$url(), { id, ...next });
/** GET /api/v1/workspaces/add/options */
export const getAddOptions = <T>() => send<{ options: T }>('GET', workspace().add.options.$url()).then((answer) => answer.options);
/** GET /api/v1/workspaces/add/browse: one folder level. The answer is the listing or a typed failure. */
export function getBrowse<T>(folder: string | null, showHidden: boolean): Promise<T> {
  const url = workspace().add.browse.$url();
  if (folder !== null) url.searchParams.set('path', folder);
  if (showHidden) url.searchParams.set('hidden', '1');
  return send<{ result: T }>('GET', url).then((answer) => answer.result);
}
/** POST /api/v1/workspaces/add: the dialog's add result (success or a typed failure). */
export const postWorkspaceAdd = <T>(input: { path: string; delivery: 'local' | 'commit'; profile: string | null; tools?: string[] }) =>
  send<{ result: T }>('POST', workspace().add.$url(), input).then((answer) => answer.result);
/** GET /api/v1/workspaces/:id/merge/targets */
export const getMergeTargets = <T>(from: string) =>
  send<{ targets: T[] }>('GET', workspace()[':id'].merge.targets.$url({ param: { id: from } })).then((a) => a.targets);
/** GET /api/v1/workspaces/:id/merge/plan?to= */
export function getMergePlan<T>(from: string, to: string): Promise<{ plan: T; backupFolder: string }> {
  const url = workspace()[':id'].merge.plan.$url({ param: { id: from } });
  url.searchParams.set('to', to);
  return send<{ plan: T; backupFolder: string }>('GET', url);
}
/** POST /api/v1/workspaces/merge */
export const postWorkspaceMerge = <T>(input: object) => send<{ summary: T }>('POST', workspace().merge.$url(), input).then((answer) => answer.summary);

/* ---- Homes ---- */

const homes = () => v1().homes;

/** GET /api/v1/homes/workspaces/:id: the home a workspace matched and where this machine differs from its manifest. */
export const getWorkspaceHome = (id: string) =>
  send<{ home: WorkspaceHomeView }>('GET', homes().workspaces[':id'].$url({ param: { id } })).then((answer) => answer.home);
/** POST /api/v1/homes/add (preview): what adding the home would do. Registers nothing; a remote is cloned and the clone thrown away. */
export const postHomeAddPreview = (input: { source: string; ref?: string }) =>
  send<{ preview: HomeAddPreview }>('POST', homes().add.$url(), { mode: 'preview', ...input }).then((answer) => answer.preview);
/** POST /api/v1/homes/add (commit): register the home. `sha` is the commit the preview showed. */
export const postHomeAdd = (input: { source: string; ref?: string; sha?: string }) =>
  send<{ id: string; notes: string[] }>('POST', homes().add.$url(), { mode: 'commit', ...input });
/** POST /api/v1/homes/pull (preview): fetch and say what a pull would change. */
export const postHomePullPreview = (id: string) =>
  send<{ pull: HomePullPreview }>('POST', homes().pull.$url(), { mode: 'preview', id }).then((answer) => answer.pull);
/** POST /api/v1/homes/pull (commit): fast-forward to `to`, the commit the preview showed. */
export const postHomePull = (id: string, to?: string) =>
  send<{ sha: string; warnings: string[]; notes: string[] }>('POST', homes().pull.$url(), { mode: 'commit', id, ...(to ? { to } : {}) });
/** POST /api/v1/homes/remove: forget the home; `deleteClone` also deletes a checkout that ACC made. */
export const postHomeRemove = (id: string, deleteClone: boolean) =>
  send<{ id: string; deleted: boolean }>('POST', homes().remove.$url(), { id, ...(deleteClone ? { delete: true } : {}) });
/** POST /api/v1/homes/reset: take the manifest values of the workspace again, like `acc home reset`. */
export const postHomeReset = (workspace: string) => send<{ message: string }>('POST', homes().reset.$url(), { workspace });

/** The message to show for a failed write: the server's reason, or the fallback. */
export function failureMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError && error.code === 'unavailable') return 'The ACC server has no write services. Restart it with acc server start.';
  if (error instanceof ApiError && error.code === 'invalid') return 'The request is not valid.';
  return error instanceof Error && error.message ? error.message : fallback;
}

export const gatewayRequest = <T>(id: string, args: string[], apply = false) =>
  send<{ view: T }>('POST', workspace().gateway.$url(), { id, args, apply }).then((r) => r.view);
