/*
 * Browser entry of the server client, for apps/dashboard. It holds no credential and imports no Node module:
 * the page talks to its own origin, and the dev proxy (or the server that serves the page) adds the bearer token.
 * Response types are inferred from the server's route table, so no schema is written twice.
 */
import { hc, type InferResponseType } from 'hono/client';
import type { AppType } from '@acc/server';

export type {
  DashboardServices,
  HookHealthReport,
  HookHealthRow,
  HookRowStatus,
  OverviewBudget,
  OverviewFeedItem,
  OverviewRepo,
  OverviewReport,
  OverviewRepoStatus,
} from '@acc/server/dashboard';

export type {
  ConfigBackupRow,
  ConfigDiffData,
  ConfigFileRow,
  ConfigFilesData,
  ConfigHistoryData,
  ConfigRestoreResult,
  ConfigWriteRow,
} from '@acc/server/config-files';
export type {
  AuditQuery,
  AuditRow,
  AuditServices,
  AuditSummary,
  AuditView,
  CheckKind,
  CorrectionRow,
  CorrectionsView,
  Finding,
  FindingStatus,
  ShortenView,
  Suggestion,
  Verdict,
} from '@acc/server/audit';

export type { LocalMachineFacts, MachinesReport, OnboardingInitResult, OnboardingReport, OnboardingToolRow } from '@acc/server/setup';

export type {
  HomeAddPreview,
  HomeCountsView,
  HomeDifferenceView,
  HomePullPreview,
  HomeServices,
  HomesReport,
  HomeView,
  HomeWorkspaceView,
  WorkspaceHomeView,
} from '@acc/server/homes';

export type {
  ArchifyEntry,
  ArchifyPage,
  FlowActionResult,
  FlowDefaultRow,
  FlowDefaults,
  FlowNodeKind,
  FlowStepStatus,
  SpecFlowData,
  SpecFlowPage,
  SpecFlowRow,
} from '@acc/server/flow';

export type {
  AcpActionResult,
  AcpAgentOption,
  AcpApprovals,
  AcpDecision,
  AcpHostState,
  AcpModelsAnswer,
  AcpPage,
  AcpParticipant,
  AcpPermissionCard,
  AcpPromptInput,
  AcpQueueItem,
  AcpRepoDetails,
  AcpRepoWorktree,
  AcpRowsMessage,
  AcpSessionItem,
  AcpSessionState,
  AcpStartInput,
  AcpWorkspaceMode,
  AcpWorkspaceOption,
  ContentFile,
  EventContent,
  StreamRow,
  StreamTurn,
  TimelineEvent,
  TimelineKind,
} from '@acc/server/acp';

/** Typed client for the same-origin `/api/v1` routes. `origin` is the page origin, e.g. `window.location.origin`. */
export function createBrowserClient(origin: string, init?: { fetch?: typeof fetch }) {
  // `X-ACC-Request` is a non-simple header: an HTML form or sendBeacon from another site cannot send it.
  return hc<AppType>(origin, { headers: { 'x-acc-request': '1' }, ...(init?.fetch ? { fetch: init.fetch } : {}) });
}

export type BrowserClient = ReturnType<typeof createBrowserClient>;

import type {
  ChangeActionResult,
  ChangesData,
  ChildrenPayload,
  FileDiffData,
  HistoryCommitData,
  MentionFiles,
  RunActionResult,
  RunsPayload,
  SideActionResult,
  SideChatList,
  SideThread,
  WorktreeActionResult,
  WorktreeInfo,
} from '@acc/server/console';

export type {
  ChangeActionResult,
  ChangeFile,
  ChangesData,
  ChildInfo,
  ChildrenPayload,
  ConsoleServices,
  FileDiffData,
  HistoryCommitData,
  MentionFiles,
  ParentInfo,
  RunActionResult,
  RunCommandView,
  RunOutputPage,
  RunView,
  RunsPayload,
  SideActionResult,
  SideChatItem,
  SideChatList,
  SideThread,
  WorktreeActionResult,
  WorktreeInfo,
} from '@acc/server/console';

/** One page of the Sessions list as GET /api/v1/sessions answers it. */
export type SessionsPageResponse = Exclude<InferResponseType<BrowserClient['api']['v1']['sessions']['$get'], 200>, { status: 'unavailable' }>;
export type SessionListRow = SessionsPageResponse['rows'][number];
export type SessionsQuery = Partial<
  Record<'page' | 'size' | 'sort' | 'dir' | 'range' | 'repo' | 'tool' | 'feature' | 'status' | 'norules' | 'locked' | 'sub', string>
>;
export type SessionsStampResponse = Exclude<InferResponseType<BrowserClient['api']['v1']['sessions']['stamp']['$get'], 200>, { status: 'unavailable' }>;
export type ShellResponse = InferResponseType<BrowserClient['api']['v1']['shell']['$get'], 200>;
export type IngestOnceResponse = InferResponseType<BrowserClient['api']['v1']['ingest']['once']['$post'], 200>;

export type {
  ApplySwitchesReport,
  ArtifactResult,
  ContentState,
  DebugEvent,
  HandoffCard,
  HandoffCardData,
  HandoffStatus,
  RulesSource,
  SessionDetailData,
  SessionFile,
  SessionRow,
  SessionStatus,
  SessionsFilters,
  SessionsKpis,
  SidebarUsageData,
  SwitchHistoryItem,
  SwitchRowBase,
  ThreadsData,
  TimelineTurn,
  TokenCounts,
  HookAdapterRow,
  HookRow,
  McpAdapterCol,
  McpData,
  McpServerRow,
  PrivacyContentRow,
  PrivacyData,
  ResolveTable,
  RuleDetailReport,
  SkillDetailReport,
  SkillFileReport,
  SwitchChangeInput,
  SwitchChoice,
  SwitchData,
  SwitchDataPage,
  SwitchRule,
  SwitchSkill,
  InstalledRow,
  InstallClash,
  InstallConfirmRequest,
  InstallPreview,
  InstallPreviewItem,
  InstallResultView,
  InstallSafety,
  TrashRow,
  UpdateView,
  VersionsData,
  SystemData,
} from '@acc/server/dashboard';

type V1 = BrowserClient['api']['v1'];
/** Memory reads (Memory pages). */
export type MemoryListResponse = InferResponseType<V1['memory']['list']['$get'], 200>;
export type MemoryRow = MemoryListResponse['rows'][number];
export type MemorySettingsResponse = InferResponseType<V1['memory']['settings']['$get'], 200>;
export type MemoryDetailResponse = InferResponseType<V1['memory']['items'][':id']['$get'], 200>;
export type RepoMemoryResponse = InferResponseType<V1['memory']['repos'][':id']['$get'], 200>;
export type SessionRecallsResponse = InferResponseType<V1['memory']['sessions'][':id']['recalls']['$get'], 200>;
export type MemoryExportResponse = InferResponseType<V1['memory']['export']['$get'], 200>;
/** Memory list filters as the URL carries them (the keys of `MemoryParams`). */
export type MemoryQuery = Partial<
  Record<'tab' | 'repo' | 'scope' | 'type' | 'status' | 'method' | 'tool' | 'pinned' | 'unassigned' | 'since' | 'q' | 'rtag' | 'page', string>
>;
/** Library reads. */
export type LibraryPromptsResponse = InferResponseType<V1['library']['prompts']['$get'], 200>;
export type LibraryAgentsResponse = InferResponseType<V1['library']['agents']['$get'], 200>;
export type LibraryToolsResponse = InferResponseType<V1['library']['tools']['$get'], 200>;
export type LibraryToolRow = LibraryToolsResponse['tools'][number];

/* Read responses of the Workspaces, Specs, Insights and Settings pages (200 bodies, inferred from the server's routes). */
export type WorkspacesResponse = InferResponseType<V1['workspaces']['$get'], 200>;
export type WorkspaceRow = WorkspacesResponse['workspaces'][number];
export type InsightsResponse = InferResponseType<V1['insights']['$get'], 200>;
export type BudgetThresholdsResponse = InferResponseType<V1['budget']['thresholds']['$get'], 200>;
export type BudgetTrendResponse = InferResponseType<V1['budget']['trend'][':id']['$get'], 200>;
export type DocsResponse = InferResponseType<V1['docs']['$get'], 200>;
export type DocFile = DocsResponse['files'][number];
export type ThreadsResponse = InferResponseType<V1['threads']['$get'], 200>;
export type ThreadRow = ThreadsResponse['threads'][number];
export type HandoffSwitchesResponse = InferResponseType<V1['handoffs']['switches']['$get'], 200>;
export type RepoHandoffResponse = InferResponseType<V1['handoffs']['repos'][':id']['$get'], 200>;
export type HealthReportResponse = InferResponseType<V1['health']['report']['$get'], 200>;
/* Session detail, the command palette and the session handoff card. */
export type TeamPreview = InferResponseType<V1['library']['team']['$get'], 200>;
export type WorkflowGraphData = InferResponseType<V1['sessions'][':id']['graph']['$get'], 200>;
export type SessionDetailResponse = Exclude<InferResponseType<V1['sessions'][':id']['detail']['$get'], 200>, { status: 'unavailable' | 'not-found' }>;
export type SessionEventsResponse = Exclude<InferResponseType<V1['sessions'][':id']['events']['$get'], 200>, { status: 'unavailable' }>;
export type SessionSummaryResponse = Exclude<InferResponseType<V1['sessions'][':id']['$get'], 200>, { status: 'unavailable' | 'not-found' }>;
export type SearchResponse = InferResponseType<V1['search']['$get'], 200>;
export type SessionHandoffResponse = InferResponseType<V1['handoffs']['repos'][':id']['sessions'][':session']['$get'], 200>;

/* ------------------------------------------------------------------------------------------------ console client */

type Failure = { ok: false; status: number; message: string };

/** A call answers the typed body, or `{ ok: false, status, message }` for 404, 503 and a refused request. */
export type ConsoleReply<T> = { ok: true; data: T } | Failure;

/**
 * Methods for the Console routes (Changes panel, Run dock, Children, Side chat, worktree actions) of the Agents page. The routes
 * read their query and body without a schema validator, so the types are written here. The write actions put their own
 * `{ ok, message }` result in `data`; `ok: false` here means the request itself failed.
 */
export function createConsoleClient(origin: string, init?: { fetch?: typeof fetch }) {
  const doFetch = init?.fetch ?? ((input: string | URL, options?: RequestInit) => fetch(input, options));
  const base = `${origin.replace(/\/$/, '')}/api/v1/acp`;
  const enc = encodeURIComponent;

  async function call<T>(path: string, options?: { method?: 'POST'; body?: unknown; query?: Record<string, string | undefined> }): Promise<ConsoleReply<T>> {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(options?.query ?? {})) if (value !== undefined) params.set(key, value);
    const url = `${base}${path}${params.size > 0 ? `?${params}` : ''}`;
    const response = await doFetch(
      url,
      options?.method === 'POST'
        ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(options.body ?? {}) }
        : { method: 'GET' }
    );
    const body = (await response.json().catch(() => null)) as (T & { message?: string }) | null;
    if (response.ok && body) return { ok: true, data: body as T };
    const message = body && typeof body === 'object' && typeof body.message === 'string' ? body.message : `Request failed (${response.status})`;
    return { ok: false, status: response.status, message };
  }

  const s = (id: string) => `/sessions/${enc(id)}`;
  return {
    changes: (id: string) => call<ChangesData>(`${s(id)}/changes`),
    diff: (id: string, path: string, force = false) => call<FileDiffData>(`${s(id)}/changes/diff`, { query: { path, force: force ? '1' : undefined } }),
    history: (id: string) => call<{ commits: HistoryCommitData[] }>(`${s(id)}/changes/history`),
    revert: (id: string, path: string) => call<ChangeActionResult>(`${s(id)}/changes/revert`, { method: 'POST', body: { path } }),
    commit: (id: string, paths: string[], message: string) => call<ChangeActionResult>(`${s(id)}/changes/commit`, { method: 'POST', body: { paths, message } }),
    suggestCommit: (id: string, paths: string[]) => call<{ subject: string }>(`${s(id)}/changes/suggest`, { method: 'POST', body: { paths } }),
    runs: (id: string, query: { commands?: boolean; run?: string; after?: number } = {}) =>
      call<RunsPayload>(`${s(id)}/runs`, {
        query: { commands: query.commands ? '1' : undefined, run: query.run, after: query.after ? String(query.after) : undefined },
      }),
    startRun: (id: string, commandId: string) => call<RunActionResult>(`${s(id)}/runs`, { method: 'POST', body: { commandId } }),
    runAction: (id: string, run: string, action: 'stop' | 'restart' | 'failure') =>
      call<RunActionResult>(`${s(id)}/runs/${enc(run)}/${action}`, { method: 'POST' }),
    children: (id: string) => call<ChildrenPayload>(`${s(id)}/children`),
    childrenCount: (ids: string[]) => call<{ count: number }>('/sessions/children-count', { query: { ids: ids.join(',') } }),
    sideChats: (id: string) => call<SideChatList>(`${s(id)}/side`),
    askSide: (id: string, input: { text: string; sideId?: string; agent?: string }) => call<SideActionResult>(`${s(id)}/side`, { method: 'POST', body: input }),
    sideChat: (side: string) => call<SideThread>(`/side/${enc(side)}`),
    closeSide: (side: string) => call<SideActionResult>(`/side/${enc(side)}/close`, { method: 'POST' }),
    deleteSide: (side: string) => call<SideActionResult>(`/side/${enc(side)}/delete`, { method: 'POST' }),
    worktree: (id: string) => call<WorktreeInfo>(`${s(id)}/worktree`),
    worktreeAction: (id: string, action: 'keep' | 'merge') => call<WorktreeActionResult>(`${s(id)}/worktree/${action}`, { method: 'POST' }),
    discardWorktree: (id: string, options: { discardChanges?: boolean; deleteBranch?: boolean } = {}) =>
      call<WorktreeActionResult>(`${s(id)}/worktree/discard`, { method: 'POST', body: options }),
    discardOrphanWorktree: (input: { workspace: string; path: string; discardChanges?: boolean }) =>
      call<WorktreeActionResult>('/worktrees/discard-orphan', { method: 'POST', body: input }),
    mentionFiles: (id: string, q: string) => call<MentionFiles>(`${s(id)}/files`, { query: { q } }),
  };
}

export type ConsoleClient = ReturnType<typeof createConsoleClient>;
