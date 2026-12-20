import { Hono } from 'hono';
import {
  MEMORY_TYPES,
  MERGE_CATEGORIES,
  MERGE_CONFLICT_KEYS,
  type IngestResult,
  type MemoryItemOp,
  type MemoryMaintenanceOp,
  type MemoryMaintenanceResult,
  type MemoryItemResult,
  type MemoryType,
} from '@acc/db';
import type { ReadCacheStats } from './cache.js';
import type { AcpServices } from './acp.js';
import type { AuditServices } from './audit.js';
import type { ConsoleServices } from './console.js';
import {
  isChangePath,
  parseCommit,
  parseDiscard,
  parseIdList,
  parseOrphan,
  parseRevert,
  parseRunsQuery,
  parseSideAsk,
  parseStartRun,
  parseSuggest,
} from './console-input.js';
import { isAcpId, parseDecision, parsePromptInput, parseSessionList, parseStartInput } from './acp-input.js';
import { acpStreamResponse, createAcpHub, type AcpHub } from './acp-stream.js';
import type { ServerContainer } from './container.js';
import type { DashboardServices, SwitchChangeInput } from './dashboard.js';
import { ARCHIFY_FILE, FLOW_FEATURE_ID, FLOW_WORKSPACE_ID, parseArchifyBuild, parseDefaultChange, parseNodeChange, type FlowServices } from './flow.js';
import { ITEM_KEY, TRASH_ID, UPDATE_TOKEN, type PackageResult, type PackageServices } from './packages.js';
import { INSTALL_MAX_BODY_BYTES, parseConfirmRequest, readPrepareForm, type InstallServices } from './install.js';
import type { IndexStatus } from './indexer/indexer.js';
import type { ReadServices } from './reads.js';
import type { ConfigFileServices } from './config-files.js';
import type { HomeAddInput, HomeServices } from './homes.js';
import type { SetupServices } from './setup.js';
import { securityMiddleware } from './security.js';

/** Repo scope the MCP process worked out for its caller (mirrors Scope in @acc/mcp). */
export interface McpScope {
  workspaceId?: string;
  global?: boolean;
  off?: boolean;
}

/** The hot MCP calls the server answers: resume_context, save_handoff and find_repo. Results are the tool results as JSON. */
export interface GatewayService {
  run(
    workspace: string,
    server: string,
    hash: string,
    call?: { tool: string; args: Record<string, unknown> }
  ): Promise<{ result: unknown } | { error: string } | null>;
  close(): Promise<void>;
}

export interface McpServices {
  gateway?: GatewayService;
  resumeContext(input: { cwd: string; scope: McpScope; branch?: string; spec?: string; client?: string }): Promise<unknown>;
  saveHandoff(input: { cwd: string; scope: McpScope; args: Record<string, string>; client?: string }): Promise<unknown>;
  findRepos(query?: string): Promise<unknown>;
  memorySearch(input: { scope: McpScope; args: Record<string, unknown>; client?: string }): Promise<unknown>;
  memorySave(input: { scope: McpScope; args: Record<string, unknown>; client?: string }): Promise<unknown>;
  /** created lists the memory ids the calling MCP connection saved: the only ones it may forget outright. */
  memoryForget(input: { scope: McpScope; args: { id?: string }; created: string[] }): Promise<unknown>;
  /** One mcp_calls row (argument names and artifact ids only). */
  recordTelemetry(row: McpTelemetryRow): Promise<unknown>;
  /** One named database operation of run_command, the child session tools or the gateway. Null when the name is not one. */
  dbOp(op: string, args: Record<string, unknown>): Promise<{ result: unknown } | null>;
}

/** Named database operations of the acc CLI (sync, status, workspace commands). */
export interface CliServices {
  /** One named operation. Null when the name is not one. */
  dbOp(op: string, args: Record<string, unknown>): Promise<{ result: unknown } | null>;
}

/** Mutations the server owns (phase 4c). Each family is added here as it moves. */
export interface WriteServices {
  /** Save the four context budget limits. */
  saveBudgetLimits(limits: Record<'rules' | 'skills' | 'total' | 'bundleSkills', number>): Promise<void>;
  /** Put the context budget limits back to the defaults. */
  resetBudgetLimits(): Promise<void>;
  /** Set one memory switch of a repo (`*` is every repo). */
  setMemorySwitch(workspace: string, key: MemorySwitchKey, on: boolean): Promise<void>;
  /** Turn a workspace off or on. False when the workspace does not exist. */
  setWorkspaceEnabled(id: string, enabled: boolean): Promise<boolean>;
  /** Set or clear (null) one memory extraction or review setting of a repo (`*` is every repo). */
  setMemorySetting(workspace: string, key: MemoryValueKey, value: string | number | null): Promise<void>;
  /** One action on many memories. Stops at the first failure and says which. */
  memoryBulk(op: MemoryBulkOp, ids: string[]): Promise<{ ok: true; count: number } | { ok: false; message: string }>;
  /** Add, edit, merge, restore a version of a memory, settle a pair in To review, or set a repo profile. */
  memoryItem(change: MemoryItemOp): Promise<{ ok: true; result: MemoryItemResult } | { ok: false; message: string }>;
  /** Purge forgotten memories, scan the repo graph, dismiss a promotion suggestion or apply an LLM review. */
  memoryMaintenance(change: MemoryMaintenanceOp): Promise<{ ok: true; result: MemoryMaintenanceResult } | { ok: false; message: string }>;
  /** Hide sessions from the Agents list, or bring them back. Answers how many changed. */
  archiveSessions(op: 'archive' | 'unarchive', ids: string[]): Promise<number>;
  /** Delete ended Agents-page sessions and their rows and files. Sessions that are live, unknown or keep a worktree come back as refused. */
  deleteSessions(ids: string[], options?: { withChildren?: boolean }): Promise<SessionDeleteResult>;
  /** Remove ACC's files from a repo and move the workspace data to the trash. Unknown workspaces and failures come back as ok:false. */
  deleteWorkspace(id: string): Promise<WorkspaceDeleteResult>;
  /** Switch tools on or off for a workspace and sync it. Data is deleted only for the ids in purge. */
  saveWorkspaceTools(id: string, tools: string[], purge: string[]): Promise<WorkspaceToolsResult>;
  /** Store project-only mode and its kept items for a workspace and sync it. Failures come back as ok:false. */
  applyProjectOnly(id: string, next: ProjectOnlyChange): Promise<ProjectOnlyResult>;
  /** Back up the database, then merge one workspace into another like `acc workspace merge`. Failures come back as ok:false. */
  mergeWorkspace(input: WorkspaceMergeInput): Promise<WorkspaceMergeOutcome>;
  /** Register a repository and sync it like `acc sync <repo>`. The outcome (success or a typed failure) is passed on as is. */
  addWorkspace(input: WorkspaceAddInput): Promise<WorkspaceAddOutcome>;
  /** Store one Settings choice: a handoff switch or the handoff summary tool. */
  saveSetting(change: SettingChange): Promise<void>;
  /** Plan a memory import (preview, writes nothing) or plan and write it (commit). Failures come back as ok:false. */
  memoryImport(input: MemoryImportInput): Promise<Outcome<{ mode: 'preview'; preview: object } | { mode: 'commit'; result: object }>>;
  /** Write a switched-off rule or skill draft from a memory into the registry. */
  memoryPromote(id: string, kind: 'rule' | 'skill'): Promise<Outcome<{ path: string }>>;
  /** Register the repo around a folder that imported sessions ran in and give it those sessions. */
  memoryRegisterFolder(folder: string): Promise<Outcome<object>>;
  /** One LLM call of the pending-memory review (up to 25 memories). Counts against the daily LLM limit. */
  memoryReviewStep(input: MemoryReviewInput): Promise<Outcome<{ total: number; step: Record<string, unknown>; usage: unknown }>>;
  /** Sync a workspace like `acc sync`, or restore its drifted files like `acc sync --restore`. */
  syncWorkspace(id: string, restore: boolean): Promise<Outcome<{ workspaceId: string; files: number; drifted: number }>>;
  /** Workspaces another one can be merged into, the likely replacement first. Writes nothing. */
  mergeTargets(from: string): Promise<Outcome<{ targets: object[] }>>;
  /** What a merge would move, per category. Writes nothing. */
  mergePlan(from: string, to: string): Promise<Outcome<{ plan: object; backupFolder: string }>>;
  /** Registry tools with their state for one workspace. */
  workspaceGateway?(id: string, args: string[], apply: boolean): Promise<Outcome<{ view: object }>>;
  workspaceTools(id: string): Promise<Outcome<{ tools: object[] }>>;
  /** Profiles, default delivery, adapters and tools the Add workspace dialog offers. */
  addOptions(): Promise<Outcome<{ options: object }>>;
  /** One level of the folder browser (names only, inside the home folder). Answers the listing or a typed failure. */
  browseFolders(folder: string | null, showHidden: boolean): Promise<{ ok: boolean } & Record<string, unknown>>;
  /** The project-only mode of a workspace and the global items its picker lists. */
  projectOnlyView(id: string): Promise<object>;
  /** What changing project-only mode would do (files per agent, tokens). Writes nothing. */
  previewProjectOnly(id: string, next: ProjectOnlyChange): Promise<Outcome<{ preview: object }>>;
}

/** A service answer: its payload, or why it did not happen. */
export type Outcome<T extends object> = ({ ok: true } & T) | { ok: false; message: string };

/** What the Memory import dialog sends. `content` is the file text. */
export interface MemoryImportInput {
  mode: 'preview' | 'commit';
  content: string;
  fileName?: string;
  format?: 'markdown' | 'acc-json' | 'agentmemory' | 'repo';
  scope?: 'global' | 'repo';
  type?: MemoryType;
  workspace?: string;
}

/** Which pending memories one review step looks at. */
export interface MemoryReviewInput {
  workspace?: string;
  again?: boolean;
  startedAt?: string;
}

/** What a session delete did. Reasons mirror DeleteResult in @acc/db. */
export interface SessionDeleteResult {
  deleted: string[];
  refused: { id: string; reason: 'live' | 'worktree' | 'unknown' }[];
}

/** What a workspace delete did: files cleaned, files kept because they were edited by hand, and the trash purge date. */
/** What a workspace merge is asked to do. Categories and conflict keys are the ones @acc/db knows. */
export interface WorkspaceMergeInput {
  from: string;
  to: string;
  categories: (typeof MERGE_CATEGORIES)[number][];
  useSource: (typeof MERGE_CONFLICT_KEYS)[number][];
  disableSource: boolean;
  removeSource: boolean;
}

/** What a merge did, in the numbers the dialog shows. */
export interface WorkspaceMergeSummary {
  moved: Record<string, number>;
  folded: number;
  rewritten: number;
  backup: string | null;
  disabledSource: boolean;
  removed: boolean;
  purgeAfter: string | null;
}

export type WorkspaceMergeOutcome = { ok: true; summary: WorkspaceMergeSummary } | { ok: false; message: string };

export type WorkspaceDeleteResult = { ok: true; removed: number; kept: number; purgeAfter: string } | { ok: false; message: string };

/** The project-only mode a workspace is switched to, and the library items that stay available. */
export interface ProjectOnlyChange {
  on: boolean;
  keep: { kind: 'rule' | 'skill' | 'prompt' | 'memory'; id: string }[];
}

/** What applying project-only mode did: the message the dashboard shows. */
export type ProjectOnlyResult = { ok: true; message: string } | { ok: false; message: string };

/** What the Add workspace dialog sends. */
export interface WorkspaceAddInput {
  path: string;
  delivery: 'local' | 'commit';
  profile: string | null;
  tools?: string[];
}

/** The outcome of an add: ok plus either the synced files or a failure code and message. Passed to the dashboard unchanged. */
export type WorkspaceAddOutcome = { ok: boolean } & Record<string, unknown>;

/** What saving a workspace's tools did: the install and setup messages worth showing. */
export type WorkspaceToolsResult = { ok: true; messages: string[] } | { ok: false; message: string };

/** A Settings write. `workspaceId` is a repo id or `*`. `value` of a handoff switch is `inherit` only for `*`. */
export type SettingChange =
  | { op: 'handoff-switch'; workspaceId: string; key: 'enabled' | 'inject'; value: 'on' | 'off' | 'inherit' }
  | { op: 'handoff-summarizer'; value: 'inherit' | 'cursor' | 'off' };

export const MEMORY_VALUE_KEYS = ['llm_provider', 'daily_llm_limit', 'auto_review', 'review_daily_limit'] as const;
export type MemoryValueKey = (typeof MEMORY_VALUE_KEYS)[number];
export const MEMORY_BULK_OPS = ['approve', 'reject', 'pin', 'unpin', 'archive', 'restore', 'forget', 'delete', 'clear-proposal', 'still-true'] as const;
export type MemoryBulkOp = (typeof MEMORY_BULK_OPS)[number];

const MEMORY_ID = /^[0-9A-Za-z]{6,40}$/;

/** A memory setting body, or null when the key, the value or the workspace is not allowed. */
function parseMemorySetting(raw: unknown): { workspace: string; key: MemoryValueKey; value: string | number | null } | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const { workspace, key, value } = raw as Record<string, unknown>;
  if (typeof workspace !== 'string' || !(workspace === '*' || WRITE_ID.test(workspace))) return null;
  if (typeof key !== 'string' || !(MEMORY_VALUE_KEYS as readonly string[]).includes(key)) return null;
  const allowed: Record<MemoryValueKey, readonly string[]> = {
    llm_provider: ['kiro', 'cursor', 'off'],
    auto_review: ['off', 'tag', 'apply'],
    daily_llm_limit: [],
    review_daily_limit: [],
  };
  if (value !== null) {
    if (key === 'llm_provider' || key === 'auto_review') {
      if (typeof value !== 'string' || !allowed[key as MemoryValueKey].includes(value)) return null;
    } else if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 500) return null;
  }
  return { workspace, key: key as MemoryValueKey, value: value as string | number | null };
}

/** A bulk memory body, or null when the action or an id is not allowed. */
function parseMemoryBulk(raw: unknown): { op: MemoryBulkOp; ids: string[] } | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const { op, ids } = raw as Record<string, unknown>;
  if (typeof op !== 'string' || !(MEMORY_BULK_OPS as readonly string[]).includes(op)) return null;
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > 200 || !ids.every((id) => typeof id === 'string' && MEMORY_ID.test(id))) return null;
  return { op: op as MemoryBulkOp, ids: ids as string[] };
}

const RESOLUTIONS = ['replace', 'keep-both', 'keep-old', 'merge'] as const;
const MEMORY_SCOPES = ['global', 'repo'] as const;

function isText(value: unknown, max: number, min = 1): value is string {
  return typeof value === 'string' && value.length >= min && value.length <= max;
}

const isMemoryId = (v: unknown): v is string => typeof v === 'string' && MEMORY_ID.test(v);
const isMemoryType = (v: unknown): v is MemoryType => typeof v === 'string' && (MEMORY_TYPES as readonly string[]).includes(v);
const isMemoryScope = (v: unknown): v is (typeof MEMORY_SCOPES)[number] => typeof v === 'string' && (MEMORY_SCOPES as readonly string[]).includes(v);
const isRepoId = (v: unknown): v is string => typeof v === 'string' && WRITE_ID.test(v);

/** A memory item write, or null when the action or any field is not allowed. Mirrors the dashboard action schemas. */
function parseMemoryItem(raw: unknown): MemoryItemOp | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const body = raw as Record<string, unknown>;
  switch (body.op) {
    case 'add': {
      const workspace = body.workspace ?? null;
      if (!isText(body.text, 2000) || !isMemoryType(body.type) || !isMemoryScope(body.scope)) return null;
      if (workspace !== null && !isRepoId(workspace)) return null;
      if (body.pending !== undefined && typeof body.pending !== 'boolean') return null;
      return { op: 'add', text: body.text, type: body.type, scope: body.scope, workspace, pending: body.pending === true };
    }
    case 'edit': {
      if (!isMemoryId(body.id)) return null;
      if (body.text !== undefined && !isText(body.text, 2000, 0)) return null;
      if (body.type !== undefined && !isMemoryType(body.type)) return null;
      if (body.scope !== undefined && !isMemoryScope(body.scope)) return null;
      if (body.workspace !== undefined && !isRepoId(body.workspace)) return null;
      if (body.reason !== undefined && !isText(body.reason, 200, 0)) return null;
      return { op: 'edit', id: body.id, text: body.text, type: body.type, scope: body.scope, workspace: body.workspace, reason: body.reason };
    }
    case 'merge':
      return isMemoryId(body.keep) && isMemoryId(body.fold) ? { op: 'merge', keep: body.keep, fold: body.fold } : null;
    case 'restore-version':
      return isMemoryId(body.id) && typeof body.version === 'number' && Number.isInteger(body.version) && body.version >= 1
        ? { op: 'restore-version', id: body.id, version: body.version }
        : null;
    case 'resolve-conflict':
      return typeof body.conflictId === 'number' &&
        Number.isInteger(body.conflictId) &&
        body.conflictId > 0 &&
        typeof body.resolution === 'string' &&
        (RESOLUTIONS as readonly string[]).includes(body.resolution)
        ? { op: 'resolve-conflict', conflictId: body.conflictId, resolution: body.resolution as (typeof RESOLUTIONS)[number] }
        : null;
    case 'profile':
      if (!isRepoId(body.workspace) || (body.text !== null && !isText(body.text, 2000, 0))) return null;
      return { op: 'profile', workspace: body.workspace, text: body.text };
    default:
      return null;
  }
}
/** A memory maintenance write, or null when the action or its id is not allowed. */
function parseMemoryMaintenance(raw: unknown): MemoryMaintenanceOp | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const body = raw as Record<string, unknown>;
  switch (body.op) {
    case 'purge':
      return { op: 'purge' };
    case 'scan-graph':
      return { op: 'scan-graph' };
    case 'dismiss-promotion':
    case 'apply-review':
      return isMemoryId(body.id) ? { op: body.op, id: body.id } : null;
    default:
      return null;
  }
}

export const MEMORY_SWITCH_KEYS = ['enabled', 'inject', 'confirmed_only', 'vectors'] as const;
export type MemorySwitchKey = (typeof MEMORY_SWITCH_KEYS)[number];

const WRITE_ID = /^[\w.@-]{1,120}$/;
const TOOL_ID = /^[a-z0-9-]{1,60}$/;
const KEEP_ID = /^[\w.@:-]{1,120}$/;
const KEEP_KINDS: readonly string[] = ['rule', 'skill', 'prompt', 'memory'];
const SESSION_ID = /^[\w-]{1,64}$/;

/** A service outcome as a response: `status: ok` plus the payload, or `status: failed` with the reason (both 200). */
function outcome(c: { json: (body: unknown) => Response }, result: { ok: boolean; message?: string } & object): Response {
  if (!result.ok) return c.json({ status: 'failed' as const, message: (result as { message?: string }).message ?? 'Action failed' });
  const payload: Record<string, unknown> = { ...result };
  delete payload.ok;
  return c.json({ status: 'ok' as const, ...payload });
}

/** A project-only change, or null when the id, the mode or a kept item is not allowed. */
function parseProjectOnly(raw: unknown): { id: string; next: ProjectOnlyChange } | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const { id, on, keep } = raw as { id?: unknown; on?: unknown; keep?: unknown };
  if (!isRepoId(id) || typeof on !== 'boolean' || !Array.isArray(keep) || keep.length > 500) return null;
  for (const item of keep as unknown[]) {
    const entry = item as { kind?: unknown; id?: unknown } | null;
    if (!entry || typeof entry !== 'object' || typeof entry.kind !== 'string' || !KEEP_KINDS.includes(entry.kind)) return null;
    if (typeof entry.id !== 'string' || !KEEP_ID.test(entry.id)) return null;
  }
  return { id, next: { on, keep: keep as ProjectOnlyChange['keep'] } };
}

/** The largest import file the server reads (the request body cap is 1 MiB). */
const IMPORT_MAX_CHARS = 1_000_000;
const IMPORT_FORMATS = ['markdown', 'acc-json', 'agentmemory', 'repo'] as const;

/** A memory import request, or null when any field is not allowed. Mirrors the dashboard dialog. */
function parseMemoryImport(raw: unknown): MemoryImportInput | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const body = raw as Record<string, unknown>;
  if (body.mode !== 'preview' && body.mode !== 'commit') return null;
  if (!isText(body.content, IMPORT_MAX_CHARS, 0)) return null;
  if (body.fileName !== undefined && !isText(body.fileName, 200, 0)) return null;
  if (body.format !== undefined && !(IMPORT_FORMATS as readonly unknown[]).includes(body.format)) return null;
  if (body.scope !== undefined && !isMemoryScope(body.scope)) return null;
  if (body.type !== undefined && !isMemoryType(body.type)) return null;
  if (body.workspace !== undefined && !isRepoId(body.workspace)) return null;
  return {
    mode: body.mode,
    content: body.content,
    ...(body.fileName !== undefined ? { fileName: body.fileName as string } : {}),
    ...(body.format !== undefined ? { format: body.format as MemoryImportInput['format'] } : {}),
    ...(body.scope !== undefined ? { scope: body.scope as MemoryImportInput['scope'] } : {}),
    ...(body.type !== undefined ? { type: body.type as MemoryType } : {}),
    ...(body.workspace !== undefined ? { workspace: body.workspace as string } : {}),
  };
}

/** A review step request, or null when a field is not allowed. */
function parseMemoryReview(raw: unknown): MemoryReviewInput | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const body = raw as Record<string, unknown>;
  if (body.workspace !== undefined && !isRepoId(body.workspace)) return null;
  if (body.again !== undefined && typeof body.again !== 'boolean') return null;
  if (body.startedAt !== undefined && (typeof body.startedAt !== 'string' || Number.isNaN(Date.parse(body.startedAt)) || body.startedAt.length > 40))
    return null;
  return {
    ...(body.workspace !== undefined ? { workspace: body.workspace as string } : {}),
    ...(body.again !== undefined ? { again: body.again as boolean } : {}),
    ...(body.startedAt !== undefined ? { startedAt: body.startedAt as string } : {}),
  };
}

/** A workspace merge request, or null when any field is not allowed. Mirrors the dashboard action checks. */
function parseMerge(raw: unknown): WorkspaceMergeInput | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const body = raw as Record<string, unknown>;
  if (typeof body.from !== 'string' || !WRITE_ID.test(body.from) || typeof body.to !== 'string' || !WRITE_ID.test(body.to)) return null;
  const list = <T extends string>(value: unknown, allowed: readonly T[]): T[] | null =>
    Array.isArray(value) && value.length <= allowed.length && value.every((item): item is T => allowed.includes(item as T)) ? (value as T[]) : null;
  const categories = list(body.categories, MERGE_CATEGORIES);
  const useSource = list(body.useSource, MERGE_CONFLICT_KEYS);
  if (!categories || !useSource || typeof body.disableSource !== 'boolean' || typeof body.removeSource !== 'boolean') return null;
  return { from: body.from, to: body.to, categories, useSource, disableSource: body.disableSource, removeSource: body.removeSource };
}

/** A Settings write, or null when the action or any field is not allowed. Mirrors the dashboard action checks. */
function parseSetting(raw: unknown): SettingChange | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const body = raw as Record<string, unknown>;
  if (body.op === 'handoff-switch') {
    if (body.workspaceId !== '*' && !isRepoId(body.workspaceId)) return null;
    if (typeof body.workspaceId !== 'string' || (body.key !== 'enabled' && body.key !== 'inject')) return null;
    if (body.value !== 'on' && body.value !== 'off' && body.value !== 'inherit') return null;
    // "inherit" resets the global switch; a repo is either on or off.
    if (body.value === 'inherit' && body.workspaceId !== '*') return null;
    return { op: 'handoff-switch', workspaceId: body.workspaceId, key: body.key, value: body.value };
  }
  if (body.op === 'handoff-summarizer') {
    return body.value === 'inherit' || body.value === 'cursor' || body.value === 'off' ? { op: 'handoff-summarizer', value: body.value } : null;
  }
  return null;
}

/** A memory switch body, or null when it is anything else. */
function parseMemorySwitch(raw: unknown): { workspace: string; key: MemorySwitchKey; on: boolean } | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const { workspace, key, on } = raw as Record<string, unknown>;
  if (typeof workspace !== 'string' || !(workspace === '*' || WRITE_ID.test(workspace))) return null;
  if (typeof key !== 'string' || !(MEMORY_SWITCH_KEYS as readonly string[]).includes(key)) return null;
  if (typeof on !== 'boolean') return null;
  return { workspace, key: key as MemorySwitchKey, on };
}

export interface McpTelemetryRow {
  tool: string;
  argKeys: string[];
  artifactIds: string[];
  resultTokens?: number;
  clientName?: string;
  clientVersion?: string;
  cwd: string;
  durationMs: number;
  ts: number;
}

/** Home ids are kebab-case (`homeConfigSchema`). */
const HOME_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const COMMIT_SHA = /^[0-9a-f]{7,64}$/;
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const HOME_SOURCE_MAX = 4096;

const isHomeId = (v: unknown): v is string => typeof v === 'string' && v.length <= 80 && HOME_ID.test(v);
const isMode = (v: unknown): v is 'preview' | 'commit' => v === 'preview' || v === 'commit';

/** An add-home body, or null when a field is not allowed. The CLI checks the folder, the URL and the ref again. */
function parseHomeAdd(raw: unknown): { mode: 'preview' | 'commit'; input: HomeAddInput & { sha?: string } } | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const body = raw as Record<string, unknown>;
  if (!isMode(body.mode)) return null;
  if (!isText(body.source, HOME_SOURCE_MAX) || CONTROL_CHARS.test(body.source) || body.source !== body.source.trim() || body.source.startsWith('-'))
    return null;
  if (body.ref !== undefined && (!isText(body.ref, 200) || CONTROL_CHARS.test(body.ref) || /\s/.test(body.ref) || body.ref.startsWith('-'))) return null;
  if (body.sha !== undefined && (typeof body.sha !== 'string' || !COMMIT_SHA.test(body.sha))) return null;
  return {
    mode: body.mode,
    input: {
      source: body.source,
      ...(body.ref !== undefined ? { ref: body.ref as string } : {}),
      ...(body.sha !== undefined ? { sha: body.sha as string } : {}),
    },
  };
}

/** A pull body, or null when a field is not allowed. `to` is the commit the preview showed. */
function parseHomePull(raw: unknown): { mode: 'preview' | 'commit'; id: string; to?: string } | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const body = raw as Record<string, unknown>;
  if (!isHomeId(body.id) || !isMode(body.mode)) return null;
  if (body.to !== undefined && (typeof body.to !== 'string' || !COMMIT_SHA.test(body.to))) return null;
  return { mode: body.mode, id: body.id, ...(body.to !== undefined ? { to: body.to as string } : {}) };
}

const BUDGET_LIMIT_KEYS = ['rules', 'skills', 'total', 'bundleSkills'] as const;

/** The four limits as whole numbers from 0 to 10000000, or null when the body is anything else. */
function parseBudgetLimits(raw: unknown): Record<(typeof BUDGET_LIMIT_KEYS)[number], number> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out = {} as Record<(typeof BUDGET_LIMIT_KEYS)[number], number>;
  for (const key of BUDGET_LIMIT_KEYS) {
    const value = (raw as Record<string, unknown>)[key];
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 10_000_000) return null;
    out[key] = value;
  }
  return out;
}

const MEMORY_SEARCH_FIELDS = ['query', 'repo', 'type'] as const;
const MEMORY_SAVE_FIELDS = ['text', 'type', 'scope'] as const;

/** Keeps only the named string fields of an object; null when one of them has another type. */
function pickStrings(raw: unknown, fields: readonly string[]): Record<string, unknown> | null {
  if (raw === undefined) return {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out: Record<string, unknown> = {};
  for (const field of fields) {
    const value = optionalString((raw as Record<string, unknown>)[field]);
    if (value === null) return null;
    if (value !== undefined) out[field] = value;
  }
  return out;
}

function stringList(value: unknown, max: number): string[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > max || value.some((item) => typeof item !== 'string')) return null;
  return value as string[];
}

function parseTelemetry(body: Record<string, unknown> | null): McpTelemetryRow | null {
  if (!body || typeof body.tool !== 'string' || !body.tool || typeof body.cwd !== 'string') return null;
  const argKeys = stringList(body.argKeys, 100);
  const artifactIds = stringList(body.artifactIds, 100);
  const clientName = optionalString(body.clientName);
  const clientVersion = optionalString(body.clientVersion);
  if (!argKeys || !artifactIds || clientName === null || clientVersion === null) return null;
  if (typeof body.durationMs !== 'number' || typeof body.ts !== 'number' || !Number.isFinite(body.durationMs) || !Number.isFinite(body.ts)) return null;
  const tokens = body.resultTokens;
  if (tokens !== undefined && (typeof tokens !== 'number' || !Number.isSafeInteger(tokens) || tokens < 0)) return null;
  return {
    ...(tokens === undefined ? {} : { resultTokens: tokens }),
    tool: body.tool,
    argKeys,
    artifactIds,
    clientName,
    clientVersion,
    cwd: body.cwd,
    durationMs: body.durationMs,
    ts: body.ts,
  };
}

const HANDOFF_FIELDS = ['goal', 'done', 'decisions', 'next', 'notes'] as const;

function optionalString(value: unknown): string | undefined | null {
  if (value === undefined || value === null) return undefined;
  return typeof value === 'string' ? value : null;
}

function parseScope(value: unknown): McpScope | null {
  if (value === undefined) return {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  const workspaceId = optionalString(v.workspaceId);
  if (workspaceId === null) return null;
  for (const flag of [v.global, v.off]) if (flag !== undefined && typeof flag !== 'boolean') return null;
  return { ...(workspaceId ? { workspaceId } : {}), ...(v.global ? { global: true } : {}), ...(v.off ? { off: true } : {}) };
}

export interface AppHooks {
  /** Called for every authenticated request except status polls; drives idle exit. */
  onActivity?: () => void;
  /** Called after the shutdown response is sent. */
  onShutdown?: () => void;
  /** Actual bound port for the exact Host allow-list. Unset means bare loopback names (in-process tests). */
  port?: () => number | undefined;
  /** One locked spool pass for POST /api/v1/ingest/once. Unset answers 503. Returns null when the pass failed or was busy. */
  ingestOnce?: () => IngestResult | null;
  /** Read services behind /summary, /shell, /health/report, /search, /sessions*, /workspaces* and /library/{switches,prompts,agents,tools}, /memory/*, /insights, /budget/*, /integrations/*, /speckit*, /handoffs/* and /threads. Unset answers 503. */
  reads?: ReadServices;
  /** Server-Sent Events behind GET /live/stream. Unset answers 503. */
  live?: { handle(request: Request, onBeat?: () => void): Response };
  /** MCP tool services behind /mcp/*. Unset answers 503. */
  mcp?: McpServices;
  /** Dashboard view readers behind /overview and /hooks/health. Unset answers 503. */
  dashboard?: DashboardServices;
  /** Home repo services behind /homes*: the Settings > Homes page and the Home line of a workspace. Unset answers 503. */
  homes?: HomeServices;
  /** Setup services behind /machines and /onboarding*. Unset answers 503. */
  setup?: SetupServices;
  /** Config file history and restore behind /settings/config-files*. Unset answers 503. */
  configFiles?: ConfigFileServices;
  /** Rules audit services behind /library/rules/audit* and /library/rules/corrections. Unset answers 503. */
  audit?: AuditServices;
  /** Library > Packages services (installed items, their updates, the trash, versions) behind /library/{installed,trash,versions}. Unset answers 503. */
  packages?: PackageServices;
  /** Library Quick install (multipart prepare + confirm) behind /install/*. Unset answers 503. */
  install?: InstallServices;
  /** Architecture (Archify) and Spec Kit flow services behind /archify*, /speckit/defaults and /speckit/specs/*. Unset answers 503. */
  flow?: FlowServices;
  /** Agents page (ACP) services behind /acp/*. Unset answers 503. */
  acp?: AcpServices;
  /** Console services (Changes, Run dock, Children, Side chat, worktree actions) behind /acp/sessions/:id/* and /acp/side/*. Unset answers 503. */
  console?: ConsoleServices;
  /** Poll period of the ACP stream hub in ms (default 500). */
  acpStreamMs?: number;
  /** CLI database operations behind /cli/db-op. Unset answers 503. */
  cli?: CliServices;
  /** Mutation services behind PUT and DELETE /budget/thresholds. Unset answers 503. */
  writes?: WriteServices;
  /** File index status shown in /health. Unset reports index: null. */
  indexStatus?: () => IndexStatus;
  /** Read cache counters shown in /health. Unset leaves the field out. */
  cacheStats?: () => ReadCacheStats;
  /** Request body cap in bytes. */
  maxBodyBytes?: number;
  /** Redacted request log sink. */
  log?: (line: string) => void;
}

/** Backup ids of acc config backups: a ULID for an indexed copy, or the file name of a first-generation copy. */
const BACKUP_ID = /^(?:[0-7][0-9A-HJKMNP-TV-Z]{25}|[a-f0-9]{10}-[^/\\\0]{1,200}\.bak)$/;

const ABSOLUTE_PATH = /^(?:[A-Za-z]:[\\/]|[\\/])/;

/** An absolute path from a query or body: a string with no NUL and a sane length. The services decide which paths hold copies. */
function configPathParam(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 && value.length <= 4096 && !value.includes('\0') && ABSOLUTE_PATH.test(value) ? value : null;
}

/** Workspace ids as stored by acc sync (repo folder names). */
const WORKSPACE_ID = /^[A-Za-z0-9._-]{1,100}$/;

/** Rule ids and skill names are kebab-case file names. */
const ARTIFACT_ID = /^[a-z0-9][a-z0-9._-]{0,119}$/i;

/** Statement ids: <rule id>#<10 hex characters>. */
const STATEMENT_ID = /^[a-z0-9][a-z0-9._-]{0,119}#[0-9a-f]{10}$/i;

const SWITCH_BATCH_MAX = 500;

/** A batch of switch changes from a request body, or null when any part is malformed. */
function parseSwitchBatch(body: unknown): SwitchChangeInput[] | null {
  if (!Array.isArray(body) || body.length === 0 || body.length > SWITCH_BATCH_MAX) return null;
  const out: SwitchChangeInput[] = [];
  for (const item of body as unknown[]) {
    if (!item || typeof item !== 'object') return null;
    const v = item as Record<string, unknown>;
    if (v.kind !== 'rule' && v.kind !== 'skill') return null;
    if (typeof v.id !== 'string' || !ARTIFACT_ID.test(v.id)) return null;
    if (v.workspaceId !== null && (typeof v.workspaceId !== 'string' || !WORKSPACE_ID.test(v.workspaceId))) return null;
    if (v.state !== 'on' && v.state !== 'off' && v.state !== 'inherit') return null;
    out.push({ kind: v.kind, id: v.id, workspaceId: v.workspaceId, state: v.state });
  }
  return out;
}

/** `7d`, `12h`, `2w`, `30m` or a day or time in ISO form (what acc rules corrections --since takes). */
const SINCE = /^(?:\d{1,4}[mhdw]|\d{4}-\d{2}-\d{2}(?:T[\d:.]{3,12}Z?)?)$/;

/** The workspace (empty or missing: the global audit) and the rule of an audit request, or null when one is not an id. */
function parseAuditQuery(workspace: unknown, rule: unknown): { workspace: string | null; rule?: string } | null {
  if (workspace !== undefined && workspace !== null && typeof workspace !== 'string') return null;
  if (rule !== undefined && rule !== null && (typeof rule !== 'string' || (rule !== '' && !ARTIFACT_ID.test(rule)))) return null;
  if (typeof workspace === 'string' && workspace !== '' && !WORKSPACE_ID.test(workspace)) return null;
  return { workspace: workspace || null, ...(rule ? { rule: rule as string } : {}) };
}
/** A real calendar day written `YYYY-MM-DD`. */
function isDay(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
}

/** A write result as a response: the payload on success, the reason with 422 when the service refused. */
function packageAnswer<T extends object>(c: { json: (body: unknown, status?: 422) => Response }, result: PackageResult<T>) {
  if (!result.ok) return c.json({ status: 'rejected' as const, error: result.error }, 422);
  return c.json({ ...result });
}

export function createApp(container: ServerContainer, token: string, hooks: AppHooks = {}) {
  if (!token) throw new Error('A server token is required');
  const startedAt = container.now().toISOString();
  const acp = hooks.acp;
  // One stream hub per app, made on the first stream request.
  let hub: AcpHub | null = null;
  const acpHub = (services: AcpServices): AcpHub =>
    (hub ??= createAcpHub(
      {
        approvals: () => services.approvals(),
        state: (id) => services.state(id),
        events: (id, after, limit) => (hooks.reads ? hooks.reads.sessionEvents(id, after, limit) : Promise.resolve(null)),
      },
      { intervalMs: hooks.acpStreamMs }
    ));
  const unavailable = { status: 'unavailable' as const };
  const invalid = { status: 'invalid' as const, error: 'The request is not valid' };
  return (
    new Hono()
      .use(
        '*',
        securityMiddleware({
          token,
          port: () => hooks.port?.(),
          maxBodyBytes: hooks.maxBodyBytes,
          log: hooks.log,
          onActivity: (path) => {
            if (path !== '/api/v1/server/status') hooks.onActivity?.();
          },
        })
      )
      .get('/api/v1/health', (c) =>
        c.json({
          status: 'ok' as const,
          time: container.now().toISOString(),
          ...container.health,
          index: hooks.indexStatus?.() ?? null,
          ...(hooks.cacheStats ? { cache: hooks.cacheStats() } : {}),
        })
      )
      .get('/api/v1/server/status', (c) => c.json({ status: 'ok' as const, pid: process.pid, startedAt, ...container.health }))
      .get('/api/v1/summary', async (c) => (hooks.reads ? c.json(await hooks.reads.summary()) : c.json({ status: 'unavailable' as const }, 503)))
      .get('/api/v1/shell', async (c) => (hooks.reads ? c.json(await hooks.reads.shell()) : c.json({ status: 'unavailable' as const }, 503)))
      .get('/api/v1/health/report', async (c) => (hooks.reads ? c.json(await hooks.reads.health()) : c.json({ status: 'unavailable' as const }, 503)))
      .get('/api/v1/search', async (c) => (hooks.reads ? c.json(await hooks.reads.search()) : c.json({ status: 'unavailable' as const }, 503)))
      .get('/api/v1/overview', async (c) => {
        const data = hooks.dashboard ? await hooks.dashboard.overview() : null;
        return data ? c.json(data) : c.json({ status: 'unavailable' as const }, 503);
      })
      .get('/api/v1/hooks/health', async (c) => {
        const data = hooks.dashboard ? await hooks.dashboard.hookHealth() : null;
        return data ? c.json(data) : c.json({ status: 'unavailable' as const }, 503);
      })
      .get('/api/v1/library/rules/audit', async (c) => {
        if (!hooks.audit) return c.json({ status: 'unavailable' as const }, 503);
        const query = parseAuditQuery(c.req.query('workspace'), c.req.query('rule'));
        if (!query) return c.json({ status: 'invalid' as const }, 400);
        return c.json(await hooks.audit.read(query));
      })
      .post('/api/v1/library/rules/audit/run', async (c) => {
        if (!hooks.audit) return c.json({ status: 'unavailable' as const }, 503);
        const body = (await c.req.json().catch(() => null)) as { workspace?: unknown; rule?: unknown; resolve?: unknown } | null;
        const query = body && !Array.isArray(body) ? parseAuditQuery(body.workspace, body.rule) : null;
        if (!query) return c.json({ status: 'invalid' as const }, 400);
        if (body?.resolve !== undefined && (typeof body.resolve !== 'boolean' || (body.resolve && !query.workspace)))
          return c.json({ status: 'invalid' as const }, 400);
        return outcome(c, await hooks.audit.run(body?.resolve ? { ...query, resolve: true } : query));
      })
      .post('/api/v1/library/rules/audit/dismiss', async (c) => {
        if (!hooks.audit) return c.json({ status: 'unavailable' as const }, 503);
        const body = (await c.req.json().catch(() => null)) as { statementId?: unknown; workspace?: unknown } | null;
        const query = body && !Array.isArray(body) ? parseAuditQuery(body.workspace, undefined) : null;
        if (!body || !query || typeof body.statementId !== 'string' || !STATEMENT_ID.test(body.statementId)) return c.json({ status: 'invalid' as const }, 400);
        return outcome(c, await hooks.audit.dismiss(body.statementId, query.workspace));
      })
      .post('/api/v1/library/rules/audit/on-demand', async (c) => {
        if (!hooks.audit) return c.json({ status: 'unavailable' as const }, 503);
        const body = (await c.req.json().catch(() => null)) as { rule?: unknown; workspace?: unknown } | null;
        if (
          !body ||
          typeof body.rule !== 'string' ||
          !ARTIFACT_ID.test(body.rule) ||
          typeof body.workspace !== 'string' ||
          !WORKSPACE_ID.test(body.workspace)
        ) {
          return c.json({ status: 'invalid' as const }, 400);
        }
        return outcome(c, await hooks.audit.onDemand(body.rule, body.workspace));
      })
      .post('/api/v1/library/rules/audit/shorten', async (c) => {
        if (!hooks.audit) return c.json({ status: 'unavailable' as const }, 503);
        const body = (await c.req.json().catch(() => null)) as { rule?: unknown; statementId?: unknown; workspace?: unknown; apply?: unknown } | null;
        if (
          !body ||
          typeof body.rule !== 'string' ||
          !ARTIFACT_ID.test(body.rule) ||
          typeof body.statementId !== 'string' ||
          !STATEMENT_ID.test(body.statementId) ||
          typeof body.workspace !== 'string' ||
          !WORKSPACE_ID.test(body.workspace) ||
          typeof body.apply !== 'boolean'
        ) {
          return c.json({ status: 'invalid' as const }, 400);
        }
        return outcome(c, await hooks.audit.shorten({ rule: body.rule, statementId: body.statementId, workspace: body.workspace, apply: body.apply }));
      })
      .get('/api/v1/library/rules/corrections', async (c) => {
        if (!hooks.audit) return c.json({ status: 'unavailable' as const }, 503);
        const { workspace, rule, since } = c.req.query();
        if (
          (workspace !== undefined && !WORKSPACE_ID.test(workspace)) ||
          (rule !== undefined && !ARTIFACT_ID.test(rule)) ||
          (since !== undefined && !SINCE.test(since))
        ) {
          return c.json({ status: 'invalid' as const }, 400);
        }
        try {
          return c.json(await hooks.audit.corrections({ ...(workspace ? { workspace } : {}), ...(rule ? { rule } : {}), ...(since ? { since } : {}) }));
        } catch {
          // A since that has the right shape but is not a time (99999d).
          return c.json({ status: 'invalid' as const }, 400);
        }
      })
      .get('/api/v1/library/rules/:id', async (c) => {
        if (!hooks.dashboard) return c.json({ status: 'unavailable' as const }, 503);
        const id = c.req.param('id');
        if (!ARTIFACT_ID.test(id)) return c.json({ status: 'invalid' as const }, 400);
        const data = await hooks.dashboard.ruleDetail(id);
        return data ? c.json(data) : c.json({ status: 'not-found' as const }, 404);
      })
      .get('/api/v1/library/skills/:id', async (c) => {
        if (!hooks.dashboard) return c.json({ status: 'unavailable' as const }, 503);
        const id = c.req.param('id');
        if (!ARTIFACT_ID.test(id)) return c.json({ status: 'invalid' as const }, 400);
        const data = await hooks.dashboard.skillDetail(id);
        return data ? c.json(data) : c.json({ status: 'not-found' as const }, 404);
      })
      .post('/api/v1/library/switches', async (c) => {
        if (!hooks.dashboard) return c.json({ status: 'unavailable' as const }, 503);
        const changes = parseSwitchBatch(await c.req.json().catch(() => null));
        if (!changes) return c.json({ status: 'invalid' as const }, 400);
        const result = await hooks.dashboard.applySwitches(changes);
        return result.ok ? c.json(result) : c.json({ status: 'rejected' as const, errors: result.errors }, 422);
      })
      .get('/api/v1/library/installed', async (c) => {
        const rows = hooks.packages ? await hooks.packages.installed() : null;
        return rows ? c.json({ rows }) : c.json({ status: 'unavailable' as const }, 503);
      })
      .post('/api/v1/library/installed/check', async (c) => {
        if (!hooks.packages) return c.json({ status: 'unavailable' as const }, 503);
        const body = (await c.req.json().catch(() => null)) as { force?: unknown } | null;
        if (!body || typeof body.force !== 'boolean') return c.json({ status: 'invalid' as const }, 400);
        return packageAnswer(c, await hooks.packages.checkUpdates(body.force));
      })
      .post('/api/v1/library/installed/update/plan', async (c) => {
        if (!hooks.packages) return c.json({ status: 'unavailable' as const }, 503);
        const body = (await c.req.json().catch(() => null)) as { key?: unknown } | null;
        if (!body || typeof body.key !== 'string' || !ITEM_KEY.test(body.key)) return c.json({ status: 'invalid' as const }, 400);
        return packageAnswer(c, await hooks.packages.planUpdate(body.key));
      })
      .post('/api/v1/library/installed/update/apply', async (c) => {
        if (!hooks.packages) return c.json({ status: 'unavailable' as const }, 503);
        const body = (await c.req.json().catch(() => null)) as { token?: unknown } | null;
        if (!body || typeof body.token !== 'string' || !UPDATE_TOKEN.test(body.token)) return c.json({ status: 'invalid' as const }, 400);
        return packageAnswer(c, await hooks.packages.applyUpdate(body.token));
      })
      .post('/api/v1/library/installed/remove', async (c) => {
        if (!hooks.packages) return c.json({ status: 'unavailable' as const }, 503);
        const body = (await c.req.json().catch(() => null)) as { key?: unknown } | null;
        if (!body || typeof body.key !== 'string' || !ITEM_KEY.test(body.key)) return c.json({ status: 'invalid' as const }, 400);
        return packageAnswer(c, await hooks.packages.uninstall(body.key));
      })
      .get('/api/v1/library/trash', async (c) => {
        const items = hooks.packages ? await hooks.packages.trash() : null;
        return items ? c.json({ items }) : c.json({ status: 'unavailable' as const }, 503);
      })
      .post('/api/v1/library/trash/restore', async (c) => {
        if (!hooks.packages) return c.json({ status: 'unavailable' as const }, 503);
        const body = (await c.req.json().catch(() => null)) as { id?: unknown } | null;
        if (!body || typeof body.id !== 'string' || !TRASH_ID.test(body.id)) return c.json({ status: 'invalid' as const }, 400);
        return packageAnswer(c, await hooks.packages.restore(body.id));
      })
      .post('/api/v1/library/trash/purge', async (c) => {
        if (!hooks.packages) return c.json({ status: 'unavailable' as const }, 503);
        return packageAnswer(c, await hooks.packages.purgeTrash());
      })
      .get('/api/v1/library/versions', async (c) => {
        const data = hooks.packages ? await hooks.packages.versions() : null;
        return data ? c.json(data) : c.json({ status: 'unavailable' as const }, 503);
      })
      .post('/api/v1/install/prepare', async (c) => {
        if (!hooks.install) return c.json({ status: 'unavailable' as const }, 503);
        const declared = Number(c.req.header('content-length') ?? 0);
        if (declared > INSTALL_MAX_BODY_BYTES) return c.json({ status: 'rejected' as const, error: 'That is larger than 64 MB.' }, 413);
        let form: FormData;
        try {
          form = await c.req.formData();
        } catch {
          return c.json({ status: 'invalid' as const }, 400);
        }
        const input = await readPrepareForm(form);
        if ('error' in input) return c.json({ status: 'rejected' as const, error: input.error }, 422);
        return packageAnswer(c, await hooks.install.prepare(input));
      })
      .post('/api/v1/install/confirm', async (c) => {
        if (!hooks.install) return c.json({ status: 'unavailable' as const }, 503);
        const parsed = parseConfirmRequest(await c.req.json().catch(() => null));
        if (!parsed) return c.json({ status: 'invalid' as const }, 400);
        const { token, ...request } = parsed;
        return packageAnswer(c, await hooks.install.confirm(token, request));
      })
      .get('/api/v1/settings/privacy', async (c) => {
        if (!hooks.dashboard) return c.json({ status: 'unavailable' as const }, 503);
        const data = await hooks.dashboard.privacy();
        return data ? c.json(data) : c.json({ status: 'unavailable' as const }, 503);
      })
      .get('/api/v1/settings/system', async (c) => {
        if (!hooks.dashboard) return c.json({ status: 'unavailable' as const }, 503);
        return c.json(await hooks.dashboard.system());
      })
      .post('/api/v1/settings/privacy/content', async (c) => {
        if (!hooks.dashboard) return c.json({ status: 'unavailable' as const }, 503);
        const body = (await c.req.json().catch(() => null)) as { workspaceId?: unknown; on?: unknown } | null;
        if (!body || typeof body.workspaceId !== 'string' || !WORKSPACE_ID.test(body.workspaceId) || typeof body.on !== 'boolean') {
          return c.json({ status: 'invalid' as const }, 400);
        }
        const result = await hooks.dashboard.setContent(body.workspaceId, body.on);
        return result.ok ? c.json({ ok: true as const }) : c.json({ status: 'rejected' as const, error: result.error }, 422);
      })
      .post('/api/v1/settings/privacy/telemetry', async (c) => {
        if (!hooks.dashboard) return c.json({ status: 'unavailable' as const }, 503);
        const body = (await c.req.json().catch(() => null)) as { on?: unknown } | null;
        if (!body || typeof body.on !== 'boolean') return c.json({ status: 'invalid' as const }, 400);
        const result = await hooks.dashboard.setTelemetry(body.on);
        return result.ok ? c.json({ ok: true as const }) : c.json({ status: 'rejected' as const, error: result.error }, 422);
      })
      .get('/api/v1/settings/config-files', async (c) =>
        hooks.configFiles ? c.json(await hooks.configFiles.files()) : c.json({ status: 'unavailable' as const }, 503)
      )
      .get('/api/v1/settings/config-files/history', async (c) => {
        if (!hooks.configFiles) return c.json({ status: 'unavailable' as const }, 503);
        const file = configPathParam(c.req.query('path'));
        if (!file) return c.json({ status: 'invalid' as const }, 400);
        const data = await hooks.configFiles.history(file);
        return data ? c.json(data) : c.json({ status: 'not-found' as const }, 404);
      })
      .get('/api/v1/settings/config-files/diff', async (c) => {
        if (!hooks.configFiles) return c.json({ status: 'unavailable' as const }, 503);
        const file = configPathParam(c.req.query('path'));
        const id = c.req.query('id');
        if (!file || (id !== undefined && !BACKUP_ID.test(id))) return c.json({ status: 'invalid' as const }, 400);
        const data = await hooks.configFiles.diff(file, id ?? null);
        return data ? c.json(data) : c.json({ status: 'not-found' as const }, 404);
      })
      .post('/api/v1/settings/config-files/restore', async (c) => {
        if (!hooks.configFiles) return c.json({ status: 'unavailable' as const }, 503);
        const body = (await c.req.json().catch(() => null)) as { path?: unknown; id?: unknown } | null;
        const file = configPathParam(body?.path);
        const id = body?.id;
        if (!file || (id !== undefined && id !== null && (typeof id !== 'string' || !BACKUP_ID.test(id)))) return c.json({ status: 'invalid' as const }, 400);
        const result = await hooks.configFiles.restore(file, typeof id === 'string' ? id : null);
        return result.ok ? c.json(result) : c.json({ status: 'rejected' as const, error: result.error }, 422);
      })
      .get('/api/v1/machines', async (c) => (hooks.setup ? c.json(await hooks.setup.machines()) : c.json({ status: 'unavailable' as const }, 503)))
      .get('/api/v1/onboarding', async (c) => (hooks.setup ? c.json(await hooks.setup.onboarding()) : c.json({ status: 'unavailable' as const }, 503)))
      .get('/api/v1/homes', async (c) => (hooks.homes ? c.json(await hooks.homes.list()) : c.json({ status: 'unavailable' as const }, 503)))
      .get('/api/v1/homes/workspaces/:id', async (c) => {
        if (!hooks.homes) return c.json({ status: 'unavailable' as const }, 503);
        const id = c.req.param('id');
        if (!WORKSPACE_ID.test(id)) return c.json({ status: 'invalid' as const }, 400);
        return outcome(c, await hooks.homes.workspace(id));
      })
      .post('/api/v1/homes/add', async (c) => {
        if (!hooks.homes) return c.json({ status: 'unavailable' as const }, 503);
        const body = parseHomeAdd(await c.req.json().catch(() => null));
        if (!body) return c.json({ status: 'invalid' as const }, 400);
        return outcome(c, body.mode === 'preview' ? await hooks.homes.previewAdd(body.input) : await hooks.homes.add(body.input));
      })
      .post('/api/v1/homes/pull', async (c) => {
        if (!hooks.homes) return c.json({ status: 'unavailable' as const }, 503);
        const body = parseHomePull(await c.req.json().catch(() => null));
        if (!body) return c.json({ status: 'invalid' as const }, 400);
        return outcome(
          c,
          body.mode === 'preview' ? await hooks.homes.previewPull(body.id) : await hooks.homes.pull({ id: body.id, ...(body.to ? { to: body.to } : {}) })
        );
      })
      .post('/api/v1/homes/remove', async (c) => {
        if (!hooks.homes) return c.json({ status: 'unavailable' as const }, 503);
        const body = (await c.req.json().catch(() => null)) as { id?: unknown; delete?: unknown } | null;
        if (!isHomeId(body?.id) || (body.delete !== undefined && typeof body.delete !== 'boolean')) return c.json({ status: 'invalid' as const }, 400);
        return outcome(c, await hooks.homes.remove({ id: body.id, deleteClone: body.delete === true }));
      })
      .post('/api/v1/homes/reset', async (c) => {
        if (!hooks.homes) return c.json({ status: 'unavailable' as const }, 503);
        const body = (await c.req.json().catch(() => null)) as { workspace?: unknown } | null;
        if (typeof body?.workspace !== 'string' || !WORKSPACE_ID.test(body.workspace)) return c.json({ status: 'invalid' as const }, 400);
        return outcome(c, await hooks.homes.reset(body.workspace));
      })
      .post('/api/v1/onboarding/init', async (c) => {
        if (!hooks.setup) return c.json({ status: 'unavailable' as const }, 503);
        const result = await hooks.setup.init();
        return result.ok ? c.json(result) : c.json({ status: 'rejected' as const, error: result.error }, 422);
      })
      .get('/api/v1/sessions', async (c) => {
        if (!hooks.reads) return c.json({ status: 'unavailable' as const }, 503);
        const page = await hooks.reads.sessionsPage(c.req.query());
        return page ? c.json(page) : c.json({ status: 'unavailable' as const }, 503);
      })
      .get('/api/v1/sessions/stamp', async (c) => {
        if (!hooks.reads) return c.json({ status: 'unavailable' as const }, 503);
        const stamp = await hooks.reads.sessionsStamp();
        return stamp ? c.json(stamp) : c.json({ status: 'unavailable' as const }, 503);
      })
      .get('/api/v1/sessions/:id/events', async (c) => {
        if (!hooks.reads) return c.json({ status: 'unavailable' as const }, 503);
        const after = Number(c.req.query('after') ?? '0');
        const limit = Number(c.req.query('limit') ?? '500');
        const page = await hooks.reads.sessionEvents(
          c.req.param('id'),
          Number.isFinite(after) && after >= 0 ? Math.floor(after) : 0,
          Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 500
        );
        return page ? c.json(page) : c.json({ status: 'unavailable' as const }, 503);
      })
      .get('/api/v1/sessions/:id/graph', async (c) => {
        if (!hooks.reads) return c.json({ status: 'unavailable' as const }, 503);
        const graph = await hooks.reads.sessionGraph(c.req.param('id'));
        return graph ? c.json(graph) : c.json({ status: 'not-found' as const }, 404);
      })
      .get('/api/v1/sessions/:id/detail', async (c) => {
        if (!hooks.reads) return c.json({ status: 'unavailable' as const }, 503);
        const detail = await hooks.reads.sessionDetail(c.req.param('id'));
        return detail ? c.json(detail) : c.json({ status: 'not-found' as const }, 404);
      })
      .get('/api/v1/sessions/:id', async (c) => {
        if (!hooks.reads) return c.json({ status: 'unavailable' as const }, 503);
        const summary = await hooks.reads.sessionSummary(c.req.param('id'));
        return summary ? c.json(summary) : c.json({ status: 'not-found' as const }, 404);
      })
      .get('/api/v1/workspaces', async (c) => {
        if (!hooks.reads) return c.json({ status: 'unavailable' as const }, 503);
        const core = await hooks.reads.workspaces();
        return core ? c.json(core) : c.json({ status: 'unavailable' as const }, 503);
      })
      .get('/api/v1/workspaces/:id', async (c) => {
        if (!hooks.reads) return c.json({ status: 'unavailable' as const }, 503);
        const core = await hooks.reads.workspaces(c.req.param('id'));
        if (!core) return c.json({ status: 'unavailable' as const }, 503);
        return core.workspaces.length > 0 ? c.json(core) : c.json({ status: 'not-found' as const }, 404);
      })
      .get('/api/v1/library/switches', async (c) => {
        if (!hooks.reads) return c.json({ status: 'unavailable' as const }, 503);
        const offset = Number(c.req.query('offset') ?? '0');
        const limit = Number(c.req.query('limit') ?? '100');
        const page = await hooks.reads.switches(
          Number.isFinite(offset) && offset >= 0 ? Math.floor(offset) : 0,
          Number.isFinite(limit) && limit >= 0 ? Math.min(Math.floor(limit), 500) : 100
        );
        return page ? c.json(page) : c.json({ status: 'unavailable' as const }, 503);
      })
      .get('/api/v1/catalog', async (c) => {
        const data = hooks.reads ? await hooks.reads.catalog() : null;
        return data ? c.json(data) : c.json({ status: 'unavailable' as const }, 503);
      })
      .get('/api/v1/library/prompts', async (c) => {
        const data = hooks.reads ? await hooks.reads.libraryPrompts() : null;
        return data ? c.json(data) : c.json({ status: 'unavailable' as const }, 503);
      })
      .get('/api/v1/library/team', async (c) => {
        const preview = await hooks.reads?.team(c.req.query('workspace'), c.req.query('team'));
        return preview ? c.json(preview) : c.json({ status: 'unavailable' as const }, 404);
      })
      .post('/api/v1/library/team', async (c) => {
        const body = await c.req.json<{ workspace?: unknown; team?: unknown; digest?: unknown }>().catch(() => null);
        if (typeof body?.workspace !== 'string' || typeof body.team !== 'string' || typeof body.digest !== 'string')
          return c.json({ status: 'invalid' as const }, 400);
        const preview = await hooks.reads?.team(body.workspace, body.team, body.digest);
        return preview ? c.json(preview) : c.json({ status: 'rejected' as const }, 409);
      })
      .get('/api/v1/library/agents', async (c) => {
        const data = hooks.reads ? await hooks.reads.libraryAgents() : null;
        return data ? c.json(data) : c.json({ status: 'unavailable' as const }, 503);
      })
      .get('/api/v1/library/tools', async (c) => {
        const data = hooks.reads ? await hooks.reads.libraryTools() : null;
        return data ? c.json(data) : c.json({ status: 'unavailable' as const }, 503);
      })
      .get('/api/v1/insights', async (c) => {
        if (!hooks.reads) return c.json({ status: 'unavailable' as const }, 503);
        const from = c.req.query('from') ?? '';
        const to = c.req.query('to') ?? '';
        if (!isDay(from) || !isDay(to)) return c.json({ status: 'invalid' as const }, 400);
        const data = await hooks.reads.insights({ from, to });
        return data ? c.json(data) : c.json({ status: 'unavailable' as const }, 503);
      })
      .get('/api/v1/budget/thresholds', async (c) => {
        const data = hooks.reads ? await hooks.reads.budgetThresholds() : null;
        return data ? c.json(data) : c.json({ status: 'unavailable' as const }, 503);
      })
      .put('/api/v1/budget/thresholds', async (c) => {
        if (!hooks.writes) return c.json({ status: 'unavailable' as const }, 503);
        const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
        const limits = parseBudgetLimits(body);
        if (!limits) return c.json({ status: 'invalid' as const }, 400);
        await hooks.writes.saveBudgetLimits(limits);
        return c.json({ status: 'ok' as const });
      })
      .delete('/api/v1/budget/thresholds', async (c) => {
        if (!hooks.writes) return c.json({ status: 'unavailable' as const }, 503);
        await hooks.writes.resetBudgetLimits();
        return c.json({ status: 'ok' as const });
      })
      .put('/api/v1/memory/switch', async (c) => {
        if (!hooks.writes) return c.json({ status: 'unavailable' as const }, 503);
        const change = parseMemorySwitch(await c.req.json().catch(() => null));
        if (!change) return c.json({ status: 'invalid' as const }, 400);
        await hooks.writes.setMemorySwitch(change.workspace, change.key, change.on);
        return c.json({ status: 'ok' as const });
      })
      .put('/api/v1/memory/setting', async (c) => {
        if (!hooks.writes) return c.json({ status: 'unavailable' as const }, 503);
        const change = parseMemorySetting(await c.req.json().catch(() => null));
        if (!change) return c.json({ status: 'invalid' as const }, 400);
        await hooks.writes.setMemorySetting(change.workspace, change.key, change.value);
        return c.json({ status: 'ok' as const });
      })
      .post('/api/v1/memory/bulk', async (c) => {
        if (!hooks.writes) return c.json({ status: 'unavailable' as const }, 503);
        const change = parseMemoryBulk(await c.req.json().catch(() => null));
        if (!change) return c.json({ status: 'invalid' as const }, 400);
        const result = await hooks.writes.memoryBulk(change.op, change.ids);
        return result.ok ? c.json({ status: 'ok' as const, count: result.count }) : c.json({ status: 'failed' as const, message: result.message });
      })
      .post('/api/v1/memory/item', async (c) => {
        if (!hooks.writes) return c.json({ status: 'unavailable' as const }, 503);
        const change = parseMemoryItem(await c.req.json().catch(() => null));
        if (!change) return c.json({ status: 'invalid' as const }, 400);
        const done = await hooks.writes.memoryItem(change);
        return done.ok ? c.json({ status: 'ok' as const, result: done.result }) : c.json({ status: 'failed' as const, message: done.message });
      })
      .post('/api/v1/memory/maintenance', async (c) => {
        if (!hooks.writes) return c.json({ status: 'unavailable' as const }, 503);
        const change = parseMemoryMaintenance(await c.req.json().catch(() => null));
        if (!change) return c.json({ status: 'invalid' as const }, 400);
        const done = await hooks.writes.memoryMaintenance(change);
        return done.ok ? c.json({ status: 'ok' as const, result: done.result }) : c.json({ status: 'failed' as const, message: done.message });
      })
      .post('/api/v1/settings', async (c) => {
        if (!hooks.writes) return c.json({ status: 'unavailable' as const }, 503);
        const change = parseSetting(await c.req.json().catch(() => null));
        if (!change) return c.json({ status: 'invalid' as const }, 400);
        await hooks.writes.saveSetting(change);
        return c.json({ status: 'ok' as const });
      })
      .post('/api/v1/sessions/archive', async (c) => {
        if (!hooks.writes) return c.json({ status: 'unavailable' as const }, 503);
        const body = (await c.req.json().catch(() => null)) as { op?: unknown; ids?: unknown } | null;
        const ids = body?.ids;
        const valid =
          (body?.op === 'archive' || body?.op === 'unarchive') &&
          Array.isArray(ids) &&
          ids.length >= 1 &&
          ids.length <= 200 &&
          ids.every((id) => typeof id === 'string' && SESSION_ID.test(id));
        if (!valid) return c.json({ status: 'invalid' as const }, 400);
        const count = await hooks.writes.archiveSessions(body.op as 'archive' | 'unarchive', ids as string[]);
        return c.json({ status: 'ok' as const, count });
      })
      .post('/api/v1/sessions/delete', async (c) => {
        if (!hooks.writes) return c.json({ status: 'unavailable' as const }, 503);
        const body = (await c.req.json().catch(() => null)) as { ids?: unknown } | null;
        const ids = body?.ids;
        const valid = Array.isArray(ids) && ids.length >= 1 && ids.length <= 200 && ids.every((id) => typeof id === 'string' && SESSION_ID.test(id));
        if (!valid) return c.json({ status: 'invalid' as const }, 400);
        const withChildren = (body as { withChildren?: unknown }).withChildren;
        if (withChildren !== undefined && typeof withChildren !== 'boolean') return c.json({ status: 'invalid' as const }, 400);
        const result = await hooks.writes.deleteSessions([...new Set(ids as string[])], withChildren ? { withChildren: true } : undefined);
        return c.json({ status: 'ok' as const, deleted: result.deleted, refused: result.refused });
      })
      .put('/api/v1/workspaces/enabled', async (c) => {
        if (!hooks.writes) return c.json({ status: 'unavailable' as const }, 503);
        const body = (await c.req.json().catch(() => null)) as { id?: unknown; enabled?: unknown } | null;
        const id = body?.id;
        if (typeof id !== 'string' || !WRITE_ID.test(id) || typeof body?.enabled !== 'boolean') return c.json({ status: 'invalid' as const }, 400);
        return (await hooks.writes.setWorkspaceEnabled(id, body.enabled)) ? c.json({ status: 'ok' as const }) : c.json({ status: 'unknown' as const }, 404);
      })
      .post('/api/v1/workspaces/delete', async (c) => {
        if (!hooks.writes) return c.json({ status: 'unavailable' as const }, 503);
        const body = (await c.req.json().catch(() => null)) as { id?: unknown } | null;
        const id = body?.id;
        if (typeof id !== 'string' || !WRITE_ID.test(id)) return c.json({ status: 'invalid' as const }, 400);
        const result = await hooks.writes.deleteWorkspace(id);
        return result.ok
          ? c.json({ status: 'ok' as const, removed: result.removed, kept: result.kept, purgeAfter: result.purgeAfter })
          : c.json({ status: 'failed' as const, message: result.message });
      })
      .post('/api/v1/workspaces/merge', async (c) => {
        if (!hooks.writes) return c.json({ status: 'unavailable' as const }, 503);
        const input = parseMerge(await c.req.json().catch(() => null));
        if (!input) return c.json({ status: 'invalid' as const }, 400);
        const done = await hooks.writes.mergeWorkspace(input);
        return done.ok ? c.json({ status: 'ok' as const, summary: done.summary }) : c.json({ status: 'failed' as const, message: done.message });
      })
      .post('/api/v1/workspaces/add', async (c) => {
        if (!hooks.writes) return c.json({ status: 'unavailable' as const }, 503);
        const body = (await c.req.json().catch(() => null)) as { path?: unknown; delivery?: unknown; profile?: unknown; tools?: unknown } | null;
        const tools = body?.tools;
        const validTools =
          tools === undefined || (Array.isArray(tools) && tools.length <= 50 && tools.every((tool) => typeof tool === 'string' && TOOL_ID.test(tool)));
        const validProfile = body?.profile === null || (typeof body?.profile === 'string' && body.profile.length >= 1 && body.profile.length <= 120);
        if (
          typeof body?.path !== 'string' ||
          body.path.length < 1 ||
          body.path.length > 4096 ||
          (body.delivery !== 'local' && body.delivery !== 'commit') ||
          !validProfile ||
          !validTools
        ) {
          return c.json({ status: 'invalid' as const }, 400);
        }
        const input: WorkspaceAddInput = {
          path: body.path,
          delivery: body.delivery,
          profile: body.profile as string | null,
          ...(tools === undefined ? {} : { tools: tools as string[] }),
        };
        return c.json({ status: 'ok' as const, result: await hooks.writes.addWorkspace(input) });
      })
      .post('/api/v1/workspaces/gateway', async (c) => {
        if (!hooks.writes?.workspaceGateway) return c.json({ status: 'unavailable' as const }, 503);
        const body = (await c.req.json().catch(() => null)) as { id?: unknown; args?: unknown; apply?: unknown } | null;
        if (
          typeof body?.id !== 'string' ||
          !WRITE_ID.test(body.id) ||
          typeof body.apply !== 'boolean' ||
          !Array.isArray(body.args) ||
          body.args.length > 3 ||
          !body.args.every((s: unknown) => typeof s === 'string' && s.length <= 200)
        )
          return c.json({ status: 'invalid' as const }, 400);
        return outcome(c, await hooks.writes.workspaceGateway(body.id, body.args, body.apply));
      })
      .post('/api/v1/workspaces/tools', async (c) => {
        if (!hooks.writes) return c.json({ status: 'unavailable' as const }, 503);
        const body = (await c.req.json().catch(() => null)) as { id?: unknown; tools?: unknown; purge?: unknown } | null;
        const id = body?.id;
        const list = (value: unknown): value is string[] =>
          Array.isArray(value) && value.length <= 50 && value.every((item) => typeof item === 'string' && TOOL_ID.test(item));
        if (typeof id !== 'string' || !WRITE_ID.test(id) || !list(body?.tools) || !list(body?.purge)) return c.json({ status: 'invalid' as const }, 400);
        const result = await hooks.writes.saveWorkspaceTools(id, body.tools, body.purge);
        return result.ok ? c.json({ status: 'ok' as const, messages: result.messages }) : c.json({ status: 'failed' as const, message: result.message });
      })
      .post('/api/v1/workspaces/project-only', async (c) => {
        if (!hooks.writes) return c.json({ status: 'unavailable' as const }, 503);
        const input = parseProjectOnly(await c.req.json().catch(() => null));
        if (!input) return c.json({ status: 'invalid' as const }, 400);
        const result = await hooks.writes.applyProjectOnly(input.id, input.next);
        return result.ok ? c.json({ status: 'ok' as const, message: result.message }) : c.json({ status: 'failed' as const, message: result.message });
      })
      .post('/api/v1/workspaces/project-only/preview', async (c) => {
        if (!hooks.writes) return c.json({ status: 'unavailable' as const }, 503);
        const input = parseProjectOnly(await c.req.json().catch(() => null));
        if (!input) return c.json({ status: 'invalid' as const }, 400);
        return outcome(c, await hooks.writes.previewProjectOnly(input.id, input.next));
      })
      .post('/api/v1/workspaces/sync', async (c) => {
        if (!hooks.writes) return c.json({ status: 'unavailable' as const }, 503);
        const body = (await c.req.json().catch(() => null)) as { id?: unknown; restore?: unknown } | null;
        if (!isRepoId(body?.id) || (body.restore !== undefined && typeof body.restore !== 'boolean')) return c.json({ status: 'invalid' as const }, 400);
        return outcome(c, await hooks.writes.syncWorkspace(body.id, body.restore === true));
      })
      .get('/api/v1/workspaces/add/options', async (c) => {
        if (!hooks.writes) return c.json({ status: 'unavailable' as const }, 503);
        return outcome(c, await hooks.writes.addOptions());
      })
      .get('/api/v1/workspaces/add/browse', async (c) => {
        if (!hooks.writes) return c.json({ status: 'unavailable' as const }, 503);
        const folder = c.req.query('path');
        if (folder !== undefined && (folder.length < 1 || folder.length > 4096)) return c.json({ status: 'invalid' as const }, 400);
        return c.json({ status: 'ok' as const, result: await hooks.writes.browseFolders(folder ?? null, c.req.query('hidden') === '1') });
      })
      .get('/api/v1/workspaces/:id/tools', async (c) => {
        if (!hooks.writes) return c.json({ status: 'unavailable' as const }, 503);
        const id = c.req.param('id');
        if (!isRepoId(id)) return c.json({ status: 'invalid' as const }, 400);
        return outcome(c, await hooks.writes.workspaceTools(id));
      })
      .get('/api/v1/workspaces/:id/project-only', async (c) => {
        if (!hooks.writes) return c.json({ status: 'unavailable' as const }, 503);
        const id = c.req.param('id');
        if (!isRepoId(id)) return c.json({ status: 'invalid' as const }, 400);
        return c.json({ status: 'ok' as const, view: await hooks.writes.projectOnlyView(id) });
      })
      .get('/api/v1/workspaces/:id/merge/targets', async (c) => {
        if (!hooks.writes) return c.json({ status: 'unavailable' as const }, 503);
        const id = c.req.param('id');
        if (!isRepoId(id)) return c.json({ status: 'invalid' as const }, 400);
        return outcome(c, await hooks.writes.mergeTargets(id));
      })
      .get('/api/v1/workspaces/:id/merge/plan', async (c) => {
        if (!hooks.writes) return c.json({ status: 'unavailable' as const }, 503);
        const id = c.req.param('id');
        const to = c.req.query('to');
        if (!isRepoId(id) || !isRepoId(to)) return c.json({ status: 'invalid' as const }, 400);
        return outcome(c, await hooks.writes.mergePlan(id, to));
      })
      .post('/api/v1/memory/import', async (c) => {
        if (!hooks.writes) return c.json({ status: 'unavailable' as const }, 503);
        const input = parseMemoryImport(await c.req.json().catch(() => null));
        if (!input) return c.json({ status: 'invalid' as const }, 400);
        return outcome(c, await hooks.writes.memoryImport(input));
      })
      .post('/api/v1/memory/promote', async (c) => {
        if (!hooks.writes) return c.json({ status: 'unavailable' as const }, 503);
        const body = (await c.req.json().catch(() => null)) as { id?: unknown; kind?: unknown } | null;
        if (!isMemoryId(body?.id) || (body.kind !== 'rule' && body.kind !== 'skill')) return c.json({ status: 'invalid' as const }, 400);
        return outcome(c, await hooks.writes.memoryPromote(body.id, body.kind));
      })
      .post('/api/v1/memory/unassigned', async (c) => {
        if (!hooks.writes) return c.json({ status: 'unavailable' as const }, 503);
        const body = (await c.req.json().catch(() => null)) as { folder?: unknown } | null;
        if (!isText(body?.folder, 1000)) return c.json({ status: 'invalid' as const }, 400);
        return outcome(c, await hooks.writes.memoryRegisterFolder(body.folder));
      })
      .post('/api/v1/memory/review', async (c) => {
        if (!hooks.writes) return c.json({ status: 'unavailable' as const }, 503);
        const input = parseMemoryReview(await c.req.json().catch(() => null));
        if (!input) return c.json({ status: 'invalid' as const }, 400);
        return outcome(c, await hooks.writes.memoryReviewStep(input));
      })
      .get('/api/v1/budget/trend/:id', async (c) => {
        if (!hooks.reads) return c.json({ status: 'unavailable' as const }, 503);
        const id = c.req.param('id');
        if (!/^[A-Za-z0-9._-]{1,100}$/.test(id)) return c.json({ status: 'invalid' as const }, 400);
        const data = await hooks.reads.budgetTrend(id);
        return data ? c.json(data) : c.json({ status: 'unavailable' as const }, 503);
      })
      .get('/api/v1/integrations/targets', async (c) => {
        const data = hooks.reads ? await hooks.reads.integrationsTargets() : null;
        return data ? c.json(data) : c.json({ status: 'unavailable' as const }, 503);
      })
      .get('/api/v1/integrations/mcp', async (c) => {
        const data = hooks.reads ? await hooks.reads.integrationsMcp() : null;
        return data ? c.json(data) : c.json({ status: 'unavailable' as const }, 503);
      })
      .get('/api/v1/speckit', async (c) => {
        const data = hooks.reads ? await hooks.reads.speckit() : null;
        return data ? c.json(data) : c.json({ status: 'unavailable' as const }, 503);
      })
      .get('/api/v1/speckit/extensions', async (c) => {
        const data = hooks.reads ? await hooks.reads.speckitExtensions() : null;
        return data ? c.json(data) : c.json({ status: 'unavailable' as const }, 503);
      })
      .get('/api/v1/archify', async (c) => (hooks.flow ? c.json(await hooks.flow.archify()) : c.json({ status: 'unavailable' as const }, 503)))
      .post('/api/v1/archify/build', async (c) => {
        if (!hooks.flow) return c.json({ status: 'unavailable' as const }, 503);
        const input = parseArchifyBuild(await c.req.json().catch(() => null));
        return input ? c.json(await hooks.flow.buildArchify(input.workspaceId)) : c.json({ status: 'invalid' as const }, 400);
      })
      .get('/api/v1/archify/files/:file', async (c) => {
        if (!hooks.flow) return c.json({ status: 'unavailable' as const }, 503);
        const file = c.req.param('file');
        if (!ARCHIFY_FILE.test(file)) return c.json({ status: 'invalid' as const }, 400);
        const html = await hooks.flow.archifyFile(file);
        if (html === null) return c.json({ status: 'not-found' as const }, 404);
        // A standalone page with its own script: inline script and style, no network, and only this site may frame it.
        return c.body(html, 200, {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
          'content-security-policy':
            "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src blob: data:; connect-src blob: data:; worker-src blob:; frame-ancestors 'self'",
        });
      })
      .get('/api/v1/speckit/defaults', async (c) => (hooks.flow ? c.json(await hooks.flow.defaults()) : c.json({ status: 'unavailable' as const }, 503)))
      .post('/api/v1/speckit/defaults', async (c) => {
        if (!hooks.flow) return c.json({ status: 'unavailable' as const }, 503);
        const input = parseDefaultChange(await c.req.json().catch(() => null));
        return input ? c.json(await hooks.flow.setDefault(input.step, input.enabled)) : c.json({ status: 'invalid' as const }, 400);
      })
      .get('/api/v1/speckit/specs/:workspace/:feature', async (c) => {
        if (!hooks.flow) return c.json({ status: 'unavailable' as const }, 503);
        const workspace = c.req.param('workspace');
        const feature = c.req.param('feature');
        if (!FLOW_WORKSPACE_ID.test(workspace) || !FLOW_FEATURE_ID.test(feature)) return c.json({ status: 'invalid' as const }, 400);
        const data = await hooks.flow.specFlow(workspace, feature);
        return data ? c.json(data) : c.json({ status: 'not-found' as const }, 404);
      })
      .post('/api/v1/speckit/specs/:workspace/:feature/switch', async (c) => {
        if (!hooks.flow) return c.json({ status: 'unavailable' as const }, 503);
        const workspaceId = c.req.param('workspace');
        const featureId = c.req.param('feature');
        const input = parseNodeChange(await c.req.json().catch(() => null), 'switch');
        if (!input || !FLOW_WORKSPACE_ID.test(workspaceId) || !FLOW_FEATURE_ID.test(featureId)) return c.json({ status: 'invalid' as const }, 400);
        return c.json(await hooks.flow.setNodeSwitch({ workspaceId, featureId, ...input }));
      })
      .post('/api/v1/speckit/specs/:workspace/:feature/reset', async (c) => {
        if (!hooks.flow) return c.json({ status: 'unavailable' as const }, 503);
        const workspaceId = c.req.param('workspace');
        const featureId = c.req.param('feature');
        const input = parseNodeChange(await c.req.json().catch(() => null), 'reset');
        if (!input || !FLOW_WORKSPACE_ID.test(workspaceId) || !FLOW_FEATURE_ID.test(featureId)) return c.json({ status: 'invalid' as const }, 400);
        return c.json(await hooks.flow.resetNodeSwitch({ workspaceId, featureId, ...input }));
      })
      .post('/api/v1/speckit/specs/:workspace/:feature/agent', async (c) => {
        if (!hooks.flow) return c.json({ status: 'unavailable' as const }, 503);
        const workspaceId = c.req.param('workspace');
        const featureId = c.req.param('feature');
        const input = parseNodeChange(await c.req.json().catch(() => null), 'agent');
        if (!input || !FLOW_WORKSPACE_ID.test(workspaceId) || !FLOW_FEATURE_ID.test(featureId)) return c.json({ status: 'invalid' as const }, 400);
        return c.json(await hooks.flow.assignAgent({ workspaceId, featureId, ...input }));
      })
      .get('/api/v1/handoffs/switches', async (c) => {
        const data = hooks.reads ? await hooks.reads.handoffSwitches() : null;
        return data ? c.json(data) : c.json({ status: 'unavailable' as const }, 503);
      })
      .get('/api/v1/handoffs/repos/:id/sessions/:session', async (c) => {
        if (!hooks.reads) return c.json({ status: 'unavailable' as const }, 503);
        const workspace = c.req.param('id');
        const session = c.req.param('session');
        if (!WORKSPACE_ID.test(workspace) || session.length === 0 || session.length > 200) return c.json({ status: 'invalid' as const }, 400);
        const data = await hooks.reads.handoffSession(session, workspace);
        return data ? c.json(data) : c.json({ status: 'unavailable' as const }, 503);
      })
      .get('/api/v1/handoffs/repos/:id', async (c) => {
        if (!hooks.reads) return c.json({ status: 'unavailable' as const }, 503);
        const id = c.req.param('id');
        if (!WORKSPACE_ID.test(id)) return c.json({ status: 'invalid' as const }, 400);
        const data = await hooks.reads.handoffRepo(id);
        return data ? c.json(data) : c.json({ status: 'unavailable' as const }, 503);
      })
      .get('/api/v1/docs', async (c) => (hooks.reads ? c.json(await hooks.reads.docs()) : c.json({ status: 'unavailable' as const }, 503)))
      .get('/api/v1/threads', async (c) => {
        const data = hooks.reads ? await hooks.reads.threads() : null;
        return data ? c.json(data) : c.json({ status: 'unavailable' as const }, 503);
      })
      .get('/api/v1/memory/list', async (c) => {
        const data = hooks.reads ? await hooks.reads.memoryList(c.req.query()) : null;
        return data ? c.json(data) : c.json({ status: 'unavailable' as const }, 503);
      })
      .get('/api/v1/memory/settings', async (c) => {
        const data = hooks.reads ? await hooks.reads.memorySettings() : null;
        return data ? c.json(data) : c.json({ status: 'unavailable' as const }, 503);
      })
      .get('/api/v1/memory/export', async (c) => {
        if (!hooks.reads) return c.json({ status: 'unavailable' as const }, 503);
        const repo = c.req.query('repo') || undefined;
        if (repo && !/^[A-Za-z0-9._-]{1,100}$/.test(repo)) return c.json({ status: 'invalid' as const }, 400);
        const data = await hooks.reads.memoryExport(c.req.query('format') === 'md' ? 'md' : 'json', repo, c.req.query('all') === '1');
        return data ? c.json(data) : c.json({ status: 'unavailable' as const }, 503);
      })
      .get('/api/v1/memory/items/:id', async (c) => {
        if (!hooks.reads) return c.json({ status: 'unavailable' as const }, 503);
        const data = await hooks.reads.memoryDetail(c.req.param('id'));
        return data ? c.json(data) : c.json({ status: 'not-found' as const }, 404);
      })
      .get('/api/v1/memory/repos/:id', async (c) => {
        const data = hooks.reads ? await hooks.reads.memoryRepo(c.req.param('id')) : null;
        return data ? c.json(data) : c.json({ status: 'unavailable' as const }, 503);
      })
      .get('/api/v1/memory/sessions/:id/recalls', async (c) => {
        const data = hooks.reads ? await hooks.reads.memorySessionRecalls(c.req.param('id')) : null;
        return data ? c.json(data) : c.json({ status: 'unavailable' as const }, 503);
      })
      .get('/api/v1/live/stream', (c) => (hooks.live ? hooks.live.handle(c.req.raw, hooks.onActivity) : c.json({ status: 'unavailable' as const }, 503)))
      .post('/api/v1/mcp/resume-context', async (c) => {
        if (!hooks.mcp) return c.json({ status: 'unavailable' as const }, 503);
        const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
        const scope = parseScope(body?.scope);
        const branch = optionalString(body?.branch);
        const spec = optionalString(body?.spec);
        const client = optionalString(body?.client);
        if (!body || typeof body.cwd !== 'string' || !body.cwd || !scope || branch === null || spec === null || client === null) {
          return c.json({ status: 'invalid' as const }, 400);
        }
        return c.json(await hooks.mcp.resumeContext({ cwd: body.cwd, scope, branch, spec, client }));
      })
      .post('/api/v1/mcp/save-handoff', async (c) => {
        if (!hooks.mcp) return c.json({ status: 'unavailable' as const }, 503);
        const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
        const scope = parseScope(body?.scope);
        const client = optionalString(body?.client);
        const raw = body?.args;
        if (!body || typeof body.cwd !== 'string' || !body.cwd || !scope || client === null || !raw || typeof raw !== 'object' || Array.isArray(raw)) {
          return c.json({ status: 'invalid' as const }, 400);
        }
        const args: Record<string, string> = {};
        for (const field of HANDOFF_FIELDS) {
          const value = optionalString((raw as Record<string, unknown>)[field]);
          if (value === null) return c.json({ status: 'invalid' as const }, 400);
          if (value !== undefined) args[field] = value;
        }
        return c.json(await hooks.mcp.saveHandoff({ cwd: body.cwd, scope, args, client }));
      })
      .get('/api/v1/mcp/repos', async (c) =>
        hooks.mcp ? c.json(await hooks.mcp.findRepos(c.req.query('query'))) : c.json({ status: 'unavailable' as const }, 503)
      )
      // Agents page (ACP). Reads answer 503 without the services; writes answer { ok, message } like the web app's actions.
      .get('/api/v1/acp/page', async (c) => (acp ? c.json(await acp.page()) : c.json(unavailable, 503)))
      .get('/api/v1/acp/approvals', (c) => (acp ? c.json(acp.approvals()) : c.json(unavailable, 503)))
      .get('/api/v1/acp/sessions/:id/state', (c) => {
        if (!acp) return c.json(unavailable, 503);
        const id = c.req.param('id');
        if (!isAcpId(id)) return c.json(invalid, 400);
        const state = acp.state(id);
        return state ? c.json(state) : c.json({ status: 'not-found' as const }, 404);
      })
      .get('/api/v1/acp/repos/:id', async (c) => {
        if (!acp) return c.json(unavailable, 503);
        const id = c.req.param('id');
        if (!WORKSPACE_ID.test(id)) return c.json(invalid, 400);
        const details = await acp.repo(id);
        return details ? c.json(details) : c.json({ status: 'not-found' as const }, 404);
      })
      .get('/api/v1/acp/agents/:agent/models', async (c) => {
        if (!acp) return c.json(unavailable, 503);
        const agent = c.req.param('agent');
        if (!isAcpId(agent)) return c.json(invalid, 400);
        return c.json(await acp.models(agent, c.req.query('refresh') === '1'));
      })
      .get('/api/v1/acp/stream', (c) => {
        if (!acp) return c.json(unavailable, 503);
        const sessions = parseSessionList(c.req.query('session'));
        if (!sessions) return c.json(invalid, 400);
        return acpStreamResponse(c.req.raw.signal, sessions, acpHub(acp), { onBeat: () => hooks.onActivity?.() });
      })
      .post('/api/v1/acp/sessions', async (c) => {
        if (!acp) return c.json(unavailable, 503);
        const input = parseStartInput(await c.req.json().catch(() => null));
        return input ? c.json(await acp.start(input)) : c.json(invalid, 400);
      })
      .post('/api/v1/acp/sessions/:id/prompt', async (c) => {
        if (!acp) return c.json(unavailable, 503);
        const input = parsePromptInput(c.req.param('id'), await c.req.json().catch(() => null));
        return input ? c.json(await acp.prompt(input)) : c.json(invalid, 400);
      })
      .post('/api/v1/acp/sessions/:id/cancel', async (c) => {
        if (!acp) return c.json(unavailable, 503);
        const id = c.req.param('id');
        return isAcpId(id) ? c.json(await acp.cancel(id)) : c.json(invalid, 400);
      })
      .post('/api/v1/acp/sessions/:id/stop', async (c) => {
        if (!acp) return c.json(unavailable, 503);
        const id = c.req.param('id');
        return isAcpId(id) ? c.json(await acp.stop(id)) : c.json(invalid, 400);
      })
      .post('/api/v1/acp/sessions/:id/resume', async (c) => {
        if (!acp) return c.json(unavailable, 503);
        const id = c.req.param('id');
        return isAcpId(id) ? c.json(await acp.resume(id)) : c.json(invalid, 400);
      })
      .post('/api/v1/acp/permissions/:id', async (c) => {
        if (!acp) return c.json(unavailable, 503);
        const id = c.req.param('id');
        const decision = parseDecision(await c.req.json().catch(() => null));
        if (!isAcpId(id) || !decision) return c.json(invalid, 400);
        return c.json(await acp.answer(id, decision));
      })
      // Console (ACP): Changes panel, Run dock, Children, Side chat and worktree actions. Local-only like every /acp route.
      .get('/api/v1/acp/sessions/children-count', (c) => {
        if (!hooks.console) return c.json(unavailable, 503);
        const ids = parseIdList(c.req.query('ids'));
        return ids ? c.json({ count: hooks.console.countChildren(ids) }) : c.json(invalid, 400);
      })
      .get('/api/v1/acp/sessions/:id/changes', async (c) => {
        if (!hooks.console) return c.json(unavailable, 503);
        const id = c.req.param('id');
        if (!isAcpId(id)) return c.json(invalid, 400);
        const result = await hooks.console.changes(id);
        return result.ok ? c.json(result.data) : c.json({ status: 'not-found' as const, message: result.message }, 404);
      })
      .get('/api/v1/acp/sessions/:id/changes/diff', async (c) => {
        if (!hooks.console) return c.json(unavailable, 503);
        const id = c.req.param('id');
        const file = c.req.query('path');
        if (!isAcpId(id) || !isChangePath(file)) return c.json(invalid, 400);
        const result = await hooks.console.diff(id, file, c.req.query('force') === '1');
        return result.ok ? c.json(result.data) : c.json({ status: 'not-found' as const, message: result.message }, 404);
      })
      .get('/api/v1/acp/sessions/:id/changes/history', async (c) => {
        if (!hooks.console) return c.json(unavailable, 503);
        const id = c.req.param('id');
        if (!isAcpId(id)) return c.json(invalid, 400);
        const result = await hooks.console.history(id);
        return result.ok ? c.json({ commits: result.data }) : c.json({ status: 'not-found' as const, message: result.message }, 404);
      })
      .post('/api/v1/acp/sessions/:id/changes/revert', async (c) => {
        if (!hooks.console) return c.json(unavailable, 503);
        const id = c.req.param('id');
        const input = parseRevert(await c.req.json().catch(() => null));
        return isAcpId(id) && input ? c.json(await hooks.console.revert({ sessionId: id, ...input })) : c.json(invalid, 400);
      })
      .post('/api/v1/acp/sessions/:id/changes/commit', async (c) => {
        if (!hooks.console) return c.json(unavailable, 503);
        const id = c.req.param('id');
        const input = parseCommit(await c.req.json().catch(() => null));
        return isAcpId(id) && input ? c.json(await hooks.console.commit({ sessionId: id, ...input })) : c.json(invalid, 400);
      })
      .post('/api/v1/acp/sessions/:id/changes/suggest', async (c) => {
        if (!hooks.console) return c.json(unavailable, 503);
        const id = c.req.param('id');
        const input = parseSuggest(await c.req.json().catch(() => null));
        return isAcpId(id) && input ? c.json(await hooks.console.suggestCommit({ sessionId: id, ...input })) : c.json(invalid, 400);
      })
      .get('/api/v1/acp/sessions/:id/runs', async (c) => {
        if (!hooks.console) return c.json(unavailable, 503);
        const id = c.req.param('id');
        const query = parseRunsQuery({ commands: c.req.query('commands'), run: c.req.query('run'), after: c.req.query('after') });
        if (!isAcpId(id) || !query) return c.json(invalid, 400);
        const result = await hooks.console.runs(id, query);
        return result.ok ? c.json(result.data) : c.json({ status: 'not-found' as const, message: result.message }, 404);
      })
      .post('/api/v1/acp/sessions/:id/runs', async (c) => {
        if (!hooks.console) return c.json(unavailable, 503);
        const id = c.req.param('id');
        const input = parseStartRun(await c.req.json().catch(() => null));
        return isAcpId(id) && input ? c.json(await hooks.console.startRun({ sessionId: id, ...input })) : c.json(invalid, 400);
      })
      .post('/api/v1/acp/sessions/:id/runs/:run/:action', async (c) => {
        if (!hooks.console) return c.json(unavailable, 503);
        const [id, run, action] = [c.req.param('id'), c.req.param('run'), c.req.param('action')];
        if (!isAcpId(id) || !isAcpId(run)) return c.json(invalid, 400);
        const input = { sessionId: id, runId: run };
        if (action === 'stop') return c.json(await hooks.console.stopRun(input));
        if (action === 'restart') return c.json(await hooks.console.restartRun(input));
        if (action === 'failure') return c.json(await hooks.console.runFailure(input));
        return c.json(invalid, 400);
      })
      .get('/api/v1/acp/sessions/:id/children', (c) => {
        if (!hooks.console) return c.json(unavailable, 503);
        const id = c.req.param('id');
        return isAcpId(id) ? c.json(hooks.console.children(id)) : c.json(invalid, 400);
      })
      .get('/api/v1/acp/sessions/:id/side', (c) => {
        if (!hooks.console) return c.json(unavailable, 503);
        const id = c.req.param('id');
        return isAcpId(id) ? c.json(hooks.console.sideChats(id)) : c.json(invalid, 400);
      })
      .post('/api/v1/acp/sessions/:id/side', async (c) => {
        if (!hooks.console) return c.json(unavailable, 503);
        const id = c.req.param('id');
        const input = parseSideAsk(await c.req.json().catch(() => null));
        return isAcpId(id) && input ? c.json(await hooks.console.askSide({ parentId: id, ...input })) : c.json(invalid, 400);
      })
      .get('/api/v1/acp/side/:side', (c) => {
        if (!hooks.console) return c.json(unavailable, 503);
        const id = c.req.param('side');
        if (!isAcpId(id)) return c.json(invalid, 400);
        const thread = hooks.console.sideChat(id);
        return thread ? c.json(thread) : c.json({ status: 'not-found' as const }, 404);
      })
      .post('/api/v1/acp/side/:side/close', async (c) => {
        if (!hooks.console) return c.json(unavailable, 503);
        const id = c.req.param('side');
        return isAcpId(id) ? c.json(await hooks.console.closeSide(id)) : c.json(invalid, 400);
      })
      .post('/api/v1/acp/side/:side/delete', async (c) => {
        if (!hooks.console) return c.json(unavailable, 503);
        const id = c.req.param('side');
        return isAcpId(id) ? c.json(await hooks.console.deleteSide(id)) : c.json(invalid, 400);
      })
      .get('/api/v1/acp/sessions/:id/worktree', async (c) => {
        if (!hooks.console) return c.json(unavailable, 503);
        const id = c.req.param('id');
        if (!isAcpId(id)) return c.json(invalid, 400);
        const info = await hooks.console.worktree(id);
        return info ? c.json(info) : c.json({ status: 'not-found' as const }, 404);
      })
      .post('/api/v1/acp/sessions/:id/worktree/:action', async (c) => {
        if (!hooks.console) return c.json(unavailable, 503);
        const [id, action] = [c.req.param('id'), c.req.param('action')];
        if (!isAcpId(id)) return c.json(invalid, 400);
        if (action === 'keep') return c.json(await hooks.console.keepWorktree(id));
        if (action === 'merge') return c.json(await hooks.console.mergeWorktree(id));
        if (action === 'discard') {
          const input = parseDiscard(await c.req.json().catch(() => null));
          return input ? c.json(await hooks.console.discardWorktree({ sessionId: id, ...input })) : c.json(invalid, 400);
        }
        return c.json(invalid, 400);
      })
      .post('/api/v1/acp/worktrees/discard-orphan', async (c) => {
        if (!hooks.console) return c.json(unavailable, 503);
        const input = parseOrphan(await c.req.json().catch(() => null));
        return input ? c.json(await hooks.console.discardOrphanWorktree(input)) : c.json(invalid, 400);
      })
      .get('/api/v1/acp/sessions/:id/files', async (c) => {
        if (!hooks.console) return c.json(unavailable, 503);
        const id = c.req.param('id');
        const query = c.req.query('q') ?? '';
        if (!isAcpId(id) || query.length > 200) return c.json(invalid, 400);
        return c.json(await hooks.console.mentionFiles(id, query));
      })
      .post('/api/v1/mcp/memory/search', async (c) => {
        if (!hooks.mcp) return c.json({ status: 'unavailable' as const }, 503);
        const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
        const scope = parseScope(body?.scope);
        const client = optionalString(body?.client);
        const args = pickStrings(body?.args, MEMORY_SEARCH_FIELDS);
        const raw = (body?.args ?? {}) as Record<string, unknown>;
        if (
          !body ||
          !scope ||
          client === null ||
          !args ||
          (raw.limit !== undefined && typeof raw.limit !== 'number') ||
          (raw.includePending !== undefined && typeof raw.includePending !== 'boolean')
        ) {
          return c.json({ status: 'invalid' as const }, 400);
        }
        if (raw.limit !== undefined) args.limit = raw.limit;
        if (raw.includePending !== undefined) args.includePending = raw.includePending;
        return c.json(await hooks.mcp.memorySearch({ scope, args, client }));
      })
      .post('/api/v1/mcp/memory/save', async (c) => {
        if (!hooks.mcp) return c.json({ status: 'unavailable' as const }, 503);
        const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
        const scope = parseScope(body?.scope);
        const client = optionalString(body?.client);
        const args = pickStrings(body?.args, MEMORY_SAVE_FIELDS);
        const entities = stringList((body?.args as Record<string, unknown> | undefined)?.entities, 50);
        if (!body || !scope || client === null || !args || !entities) return c.json({ status: 'invalid' as const }, 400);
        if (entities.length) args.entities = entities;
        return c.json(await hooks.mcp.memorySave({ scope, args, client }));
      })
      .post('/api/v1/mcp/memory/forget', async (c) => {
        if (!hooks.mcp) return c.json({ status: 'unavailable' as const }, 503);
        const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
        const scope = parseScope(body?.scope);
        const args = pickStrings(body?.args, ['id']);
        const created = stringList(body?.created, 1000);
        if (!body || !scope || !args || !created) return c.json({ status: 'invalid' as const }, 400);
        return c.json(await hooks.mcp.memoryForget({ scope, args: args as { id?: string }, created }));
      })
      .post('/api/v1/mcp/telemetry', async (c) => {
        if (!hooks.mcp) return c.json({ status: 'unavailable' as const }, 503);
        const row = parseTelemetry((await c.req.json().catch(() => null)) as Record<string, unknown> | null);
        if (!row) return c.json({ status: 'invalid' as const }, 400);
        await hooks.mcp.recordTelemetry(row);
        return c.json({ recorded: true });
      })
      .post('/api/v1/gateway/:operation', async (c) => {
        const service = hooks.mcp?.gateway;
        if (!service) return c.json({ status: 'unavailable' }, 503);
        const operation = c.req.param('operation');
        const body: Record<string, unknown> | null = await c.req.json().catch(() => null);
        const { workspace, server, hash, tool, args } = body ?? {};
        if (!workspace || typeof workspace !== 'string' || typeof server !== 'string' || typeof hash !== 'string') return c.json({ status: 'invalid' }, 400);
        let call;
        if (operation === 'call') {
          if (typeof tool !== 'string' || !args || typeof args !== 'object' || Array.isArray(args)) return c.json({ status: 'invalid' }, 400);
          call = { tool, args: args as Record<string, unknown> };
        } else if (operation !== 'list') return c.json({ status: 'invalid' }, 400);
        const answer = await service.run(workspace, server, hash, call);
        return answer ? c.json(answer) : c.json({ status: 'unavailable' }, 503);
      })
      .post('/api/v1/mcp/db-op', async (c) => {
        if (!hooks.mcp) return c.json({ status: 'unavailable' as const }, 503);
        const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
        const args = body?.args ?? {};
        if (!body || typeof body.op !== 'string' || !args || typeof args !== 'object' || Array.isArray(args))
          return c.json({ status: 'invalid' as const }, 400);
        const answer = await hooks.mcp.dbOp(body.op, args as Record<string, unknown>);
        return answer ? c.json(answer) : c.json({ status: 'invalid' as const }, 400);
      })
      .post('/api/v1/cli/db-op', async (c) => {
        if (!hooks.cli) return c.json({ status: 'unavailable' as const }, 503);
        const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
        const args = body?.args ?? {};
        if (!body || typeof body.op !== 'string' || !args || typeof args !== 'object' || Array.isArray(args))
          return c.json({ status: 'invalid' as const }, 400);
        const answer = await hooks.cli.dbOp(body.op, args as Record<string, unknown>);
        return answer ? c.json(answer) : c.json({ status: 'invalid' as const }, 400);
      })
      .post('/api/v1/cli/db-op', async (c) => {
        if (!hooks.cli) return c.json({ status: 'unavailable' as const }, 503);
        const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
        const args = body?.args ?? {};
        if (!body || typeof body.op !== 'string' || !args || typeof args !== 'object' || Array.isArray(args))
          return c.json({ status: 'invalid' as const }, 400);
        const answer = await hooks.cli.dbOp(body.op, args as Record<string, unknown>);
        return answer ? c.json(answer) : c.json({ status: 'invalid' as const }, 400);
      })
      .post('/api/v1/ingest/once', (c) => {
        if (!hooks.ingestOnce) return c.json({ status: 'unavailable' as const }, 503);
        const result = hooks.ingestOnce();
        return c.json({ status: 'ok' as const, ran: result !== null, result });
      })
      .post('/api/v1/server/shutdown', (c) => {
        // Shutdown is an authenticated request, not a signal, so it behaves the same on Windows and POSIX.
        setImmediate(() => hooks.onShutdown?.());
        return c.json({ status: 'stopping' as const }, 202);
      })
  );
}

export type AppType = ReturnType<typeof createApp>;
