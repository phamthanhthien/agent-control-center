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
import type { ServerContainer } from './container.js';
import type { IndexStatus } from './indexer/indexer.js';
import type { ReadServices } from './reads.js';
import { securityMiddleware } from './security.js';

/** Repo scope the MCP process worked out for its caller (mirrors Scope in @acc/mcp). */
export interface McpScope {
  workspaceId?: string;
  global?: boolean;
  off?: boolean;
}

/** The hot MCP calls the server answers: resume_context, save_handoff and find_repo. Results are the tool results as JSON. */
export interface McpServices {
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
  /** Store or clear one spec flow choice: a node switch, or the agent of the flow or of a node. */
  specFlow(change: SpecFlowChange): Promise<void>;
  /** Hide sessions from the Agents list, or bring them back. Answers how many changed. */
  archiveSessions(op: 'archive' | 'unarchive', ids: string[]): Promise<number>;
  /** Delete ended Agents-page sessions and their rows and files. Sessions that are live, unknown or keep a worktree come back as refused. */
  deleteSessions(ids: string[]): Promise<SessionDeleteResult>;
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
  /** Store one Settings choice: a handoff switch, the handoff summary tool or a Spec Kit step default. */
  saveSetting(change: SettingChange): Promise<void>;
  /** Library changes that need no staged preview: update check, uninstall, restore from trash, empty the trash. Failures come back as ok:false. */
  libraryAction(change: LibraryChange): Promise<LibraryOutcome>;
}

/** A stateless Library change. Installs and updates keep their staged previews in the web process and are not here. */
export type LibraryChange = { op: 'check-updates'; force: boolean } | { op: 'uninstall'; key: string } | { op: 'restore'; id: string } | { op: 'purge-trash' };

/** What a Library change did: the number of updates found, or the key it touched. */
export type LibraryOutcome = { ok: true; updates?: number; key?: string } | { ok: false; message: string };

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

/** The Spec Kit steps whose default can change (mirrors FLOW_CORE_STEPS in @acc/core). */
export const FLOW_DEFAULT_STEPS = ['specify', 'clarify', 'plan', 'tasks', 'implement', 'converge'] as const;

/** A Settings write. `workspaceId` is a repo id or `*`. `value` of a handoff switch is `inherit` only for `*`. */
export type SettingChange =
  | { op: 'handoff-switch'; workspaceId: string; key: 'enabled' | 'inject'; value: 'on' | 'off' | 'inherit' }
  | { op: 'handoff-summarizer'; value: 'inherit' | 'cursor' | 'off' }
  | { op: 'flow-default'; step: (typeof FLOW_DEFAULT_STEPS)[number]; value: 'on' | 'off' };

/** A spec flow write. `nodeKey` is empty only for `assign` (the whole flow). `value` null removes the choice. */
export type SpecFlowChange =
  | { op: 'switch'; workspaceId: string; featureId: string; nodeKey: string; value: 'on' | 'off' | null }
  | { op: 'assign'; workspaceId: string; featureId: string; nodeKey: string; agent: string | null };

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
const FEATURE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/;
const AGENT_ID = /^[a-z0-9-]{1,60}$/;
const SESSION_ID = /^[\w-]{1,64}$/;
const LIBRARY_KEY = /^(skill|rule|prompt|mcp):[a-z0-9]+(?:-[a-z0-9]+)*$/;
const TRASH_ID = /^[0-9a-z-]{1,200}$/;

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

/** A Library change, or null when the op or any field is not allowed. Mirrors the dashboard action checks. */
function parseLibrary(raw: unknown): LibraryChange | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const body = raw as { op?: unknown; force?: unknown; key?: unknown; id?: unknown };
  if (body.op === 'check-updates') return typeof body.force === 'boolean' ? { op: 'check-updates', force: body.force } : null;
  if (body.op === 'uninstall') return typeof body.key === 'string' && LIBRARY_KEY.test(body.key) ? { op: 'uninstall', key: body.key } : null;
  if (body.op === 'restore') return typeof body.id === 'string' && TRASH_ID.test(body.id) ? { op: 'restore', id: body.id } : null;
  if (body.op === 'purge-trash') return { op: 'purge-trash' };
  return null;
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
  if (body.op === 'flow-default') {
    const step = FLOW_DEFAULT_STEPS.find((item) => item === body.step);
    return step && (body.value === 'on' || body.value === 'off') ? { op: 'flow-default', step, value: body.value } : null;
  }
  return null;
}

/** A spec flow write, or null when the action or any field is not allowed. Mirrors the dashboard action schemas. */
function parseSpecFlow(raw: unknown): SpecFlowChange | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const body = raw as Record<string, unknown>;
  if (!isRepoId(body.workspaceId) || typeof body.featureId !== 'string' || !FEATURE_ID.test(body.featureId)) return null;
  if (typeof body.nodeKey !== 'string' || body.nodeKey.length > 400) return null;
  const base = { workspaceId: body.workspaceId, featureId: body.featureId, nodeKey: body.nodeKey };
  if (body.op === 'switch') {
    if (base.nodeKey === '') return null;
    return body.value === 'on' || body.value === 'off' || body.value === null ? { op: 'switch', ...base, value: body.value } : null;
  }
  if (body.op === 'assign') {
    return body.agent === null || (typeof body.agent === 'string' && AGENT_ID.test(body.agent)) ? { op: 'assign', ...base, agent: body.agent } : null;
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
  clientName?: string;
  clientVersion?: string;
  cwd: string;
  durationMs: number;
  ts: number;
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
  return { tool: body.tool, argKeys, artifactIds, clientName, clientVersion, cwd: body.cwd, durationMs: body.durationMs, ts: body.ts };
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
  /** Server-Sent Events behind GET /acp/approvals/stream. Unset answers 503. */
  approvals?: { handle(request: Request, onBeat?: () => void): Response };
  /** MCP tool services behind /mcp/*. Unset answers 503. */
  mcp?: McpServices;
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

/** Workspace ids as stored by acc sync (repo folder names). */
const WORKSPACE_ID = /^[A-Za-z0-9._-]{1,100}$/;

/** A real calendar day written `YYYY-MM-DD`. */
function isDay(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
}

export function createApp(container: ServerContainer, token: string, hooks: AppHooks = {}) {
  if (!token) throw new Error('A server token is required');
  const startedAt = container.now().toISOString();
  return new Hono()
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
    .post('/api/v1/spec-flow', async (c) => {
      if (!hooks.writes) return c.json({ status: 'unavailable' as const }, 503);
      const change = parseSpecFlow(await c.req.json().catch(() => null));
      if (!change) return c.json({ status: 'invalid' as const }, 400);
      await hooks.writes.specFlow(change);
      return c.json({ status: 'ok' as const });
    })
    .post('/api/v1/library', async (c) => {
      if (!hooks.writes) return c.json({ status: 'unavailable' as const }, 503);
      const change = parseLibrary(await c.req.json().catch(() => null));
      if (!change) return c.json({ status: 'invalid' as const }, 400);
      const done = await hooks.writes.libraryAction(change);
      if (!done.ok) return c.json({ status: 'failed' as const, message: done.message });
      return c.json({ status: 'ok' as const, updates: done.updates ?? null, key: done.key ?? null });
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
      const result = await hooks.writes.deleteSessions([...new Set(ids as string[])]);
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
      const body = (await c.req.json().catch(() => null)) as { id?: unknown; on?: unknown; keep?: unknown } | null;
      const id = body?.id;
      const keep = body?.keep;
      const validKeep =
        Array.isArray(keep) &&
        keep.length <= 500 &&
        keep.every((item) => {
          const entry = item as { kind?: unknown; id?: unknown } | null;
          return (
            typeof entry === 'object' &&
            entry !== null &&
            typeof entry.kind === 'string' &&
            KEEP_KINDS.includes(entry.kind) &&
            typeof entry.id === 'string' &&
            KEEP_ID.test(entry.id)
          );
        });
      if (typeof id !== 'string' || !WRITE_ID.test(id) || typeof body?.on !== 'boolean' || !validKeep) return c.json({ status: 'invalid' as const }, 400);
      const result = await hooks.writes.applyProjectOnly(id, { on: body.on, keep: keep as ProjectOnlyChange['keep'] });
      return result.ok ? c.json({ status: 'ok' as const, message: result.message }) : c.json({ status: 'failed' as const, message: result.message });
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
    .get('/api/v1/acp/approvals/stream', (c) =>
      hooks.approvals ? hooks.approvals.handle(c.req.raw, hooks.onActivity) : c.json({ status: 'unavailable' as const }, 503)
    )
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
    .post('/api/v1/mcp/db-op', async (c) => {
      if (!hooks.mcp) return c.json({ status: 'unavailable' as const }, 503);
      const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
      const args = body?.args ?? {};
      if (!body || typeof body.op !== 'string' || !args || typeof args !== 'object' || Array.isArray(args)) return c.json({ status: 'invalid' as const }, 400);
      const answer = await hooks.mcp.dbOp(body.op, args as Record<string, unknown>);
      return answer ? c.json(answer) : c.json({ status: 'invalid' as const }, 400);
    })
    .post('/api/v1/cli/db-op', async (c) => {
      if (!hooks.cli) return c.json({ status: 'unavailable' as const }, 503);
      const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
      const args = body?.args ?? {};
      if (!body || typeof body.op !== 'string' || !args || typeof args !== 'object' || Array.isArray(args)) return c.json({ status: 'invalid' as const }, 400);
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
    });
}

export type AppType = ReturnType<typeof createApp>;
