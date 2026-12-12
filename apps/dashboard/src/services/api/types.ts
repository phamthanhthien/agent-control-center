import type {
  ArtifactResult,
  HookHealthRow,
  SwitchData,
  OverviewRepoStatus,
  SearchResponse,
  MemoryDetailResponse,
  MemoryListResponse,
  MemorySettingsResponse,
  RepoMemoryResponse,
  SessionRecallsResponse,
  SessionRow,
  SessionsFilters,
  SessionsKpis,
  SessionsPageResponse,
  SessionDetailData,
  SessionStatus,
  SidebarUsageData,
} from '@acc/server-client/browser';

/*
 * The payload types the pages ported from apps/web use, under the names apps/web gives them (lib/server/*). They all
 * come from the server's route table or its type re-exports (@acc/server-client/browser); nothing is redeclared except
 * the few shapes the dashboard assembles itself from two reads (the Sessions page, the live header).
 */

export type {
  ContentFile,
  ContentState,
  DebugEvent,
  EventContent,
  HandoffCard,
  HandoffCardData,
  HandoffStatus,
  HookHealthRow,
  HookRowStatus,
  RulesSource,
  SessionDetailData,
  SessionFile,
  SessionRow,
  SessionStatus,
  SessionsFilters,
  SessionsKpis,
  StreamRow,
  StreamTurn,
  SwitchData,
  SwitchRowBase,
  ThreadsData,
  TimelineEvent,
  TimelineKind,
  TimelineTurn,
  TokenCounts,
} from '@acc/server-client/browser';

export type RepoStatus = OverviewRepoStatus;
/** How one switch resolves for a global and a repo choice (@acc/core ArtifactState). */
export type ArtifactState = ArtifactResult;
/** How a tool receives a Spec Kit skill in a repo (@acc/core SpeckitDelivery). */
export type SpeckitDelivery = SwitchData['speckit']['delivery'][string][number]['how'];
export type SidebarUsage = SidebarUsageData;
export type SearchEntry = SearchResponse[number];
export type RecallLogRow = SessionRecallsResponse['rows'][number];

/** Result of a write action, as the confirm dialog reports it. */
export interface ActionResult {
  ok: boolean;
  message: string;
}

export type SessionsState = 'data' | 'nohooks' | 'noevents' | 'silent';

/** One page of the Sessions list with hook health (GET /api/v1/sessions + GET /api/v1/hooks/health), as apps/web shapes it. */
export interface SessionsPageData {
  nowMs: number;
  /** Digest of the whole sessions table. The live poller compares against it. */
  stamp: string;
  state: SessionsState;
  /** Only the rows of the current page. */
  sessions: SessionRow[];
  /** Rows that match the filters, across all pages. */
  total: number;
  page: number;
  pageSize: number;
  filters: SessionsFilters;
  /** Order the user picked, or null for live first and newest activity. It is not a filter: clearing filters keeps it. */
  sort: SessionsPageResponse['sort'];
  kpis: SessionsKpis;
  repos: string[];
  tools: string[];
  features: string[];
  health: HookHealthRow[];
}

/** Live header numbers of a session, sent with every session message. */
export interface SessionLive {
  status: SessionStatus;
  endedAt: string | null;
  lastEventAt: string;
  maxSeq: number;
  counters: SessionDetailData['counters'];
}

/* Memory: the shapes of apps/web (features/memory/server/memory.ts) as the memory read routes answer them. */
export type MemoryListData = MemoryListResponse;
export type MemoryDetailData = MemoryDetailResponse;
export type MemorySettingsData = MemorySettingsResponse;
export type RepoMemoryData = RepoMemoryResponse;
export type MemoryRow = MemoryListResponse['rows'][number];
export type GraphTabData = NonNullable<MemoryListResponse['graph']>;
export type GraphMap = GraphTabData['map'];
export type GraphNode = GraphMap['nodes'][number];
export type GraphRepoSummary = GraphTabData['repos'][number];
export type UsedByAgentsData = MemoryListResponse['used'];
export type ConflictView = MemoryListResponse['conflicts'][number];
export type PromotionSuggestion = MemoryListResponse['promotions'][number];
export type PromotedView = MemoryListResponse['promoted'][number];
export type ReviewData = MemoryListResponse['review'];
export type ReviewView = ReviewData['byId'][string];
export type VersionView = MemoryDetailResponse['versions'][number];
export type MemoryRepoSetting = MemorySettingsResponse['repos'][number];
export type MemoryDoctor = NonNullable<MemorySettingsResponse['doctor']>;
export type UnassignedFolder = MemorySettingsResponse['unassigned'][number];
/** One Spec Kit feature of a workspace with the sessions that worked on it (apps/web lib/server/sessions.ts). */
export interface WorkflowFeature {
  id: string;
  name: string;
  stage: string;
  tasksDone: number;
  tasksTotal: number;
  skipClarify: boolean;
  agent: { id: string; source: 'assigned' | 'session' } | null;
  sessions: { id: string; tool: string; startedAt: string; d: number; status: SessionStatus }[];
}
