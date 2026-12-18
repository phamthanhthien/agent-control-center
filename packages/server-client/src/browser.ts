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

export type { LocalMachineFacts, MachinesReport, OnboardingInitResult, OnboardingReport, OnboardingToolRow } from '@acc/server/setup';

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
export type SessionDetailResponse = Exclude<InferResponseType<V1['sessions'][':id']['detail']['$get'], 200>, { status: 'unavailable' | 'not-found' }>;
export type SessionEventsResponse = Exclude<InferResponseType<V1['sessions'][':id']['events']['$get'], 200>, { status: 'unavailable' }>;
export type SessionSummaryResponse = Exclude<InferResponseType<V1['sessions'][':id']['$get'], 200>, { status: 'unavailable' | 'not-found' }>;
export type SearchResponse = InferResponseType<V1['search']['$get'], 200>;
export type SessionHandoffResponse = InferResponseType<V1['handoffs']['repos'][':id']['sessions'][':session']['$get'], 200>;
