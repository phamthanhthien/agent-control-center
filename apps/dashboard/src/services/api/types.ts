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
/* Library registry payloads (apps/web features/library/server/registry.ts). */
export type TargetKey = 'cursor' | 'kiro' | 'agents-md' | 'claude-code' | 'codex';

export type OutputPreview = { path: string; note: string; content: string };

export type TargetRow = { id: TargetKey; enabled: boolean; renderedAs: string; renderedMono: string; output: string; outputMono: boolean };

export type RuleItem = {
  id: string;
  title: string;
  description: string | null;
  activation: 'always' | 'glob' | 'auto' | 'manual';
  globs: string[];
  tags: string[];
  scope: string;
  critical: boolean;
  locked: boolean;
  priority: number;
  owner: string | null;
  since: string | null;
  path: string;
  editorUrl: string;
  group: string;
  bodyHtml: string;
  frontmatter: string;
  applied: TargetKey[];
  outputs: Record<'cursor' | 'kiro' | 'claude' | 'codex' | 'agents', OutputPreview>;
  targetRows: TargetRow[];
};

export type SkillItem = {
  name: string;
  description: string;
  invocation: 'auto' | 'manual';
  tags: string[];
  scope: string;
  path: string;
  group: string;
};

export type PromptItem = { id: string; title: string; description: string; path: string; body: string; args: string[] };

export type AgentItem = { position?: string | null; name: string; description: string; tools: string[]; model: string | null; path: string; body: string };

export type RuleWorkspace = { id: string; via: 'file' | 'mcp' | null; status: 'drift' | 'synced' | 'error' | 'none'; drift: number };

export type RuleCheck = { ok: boolean; text: string; mono?: string; after?: string };

export type RuleHistory = { hash: string; ago: string; subject: string; added: number | null; removed: number | null };

export type RuleDetail = { rule: RuleItem; rulesVersion: string; workspaces: RuleWorkspace[]; receiving: number; checks: RuleCheck[]; history: RuleHistory[] };

export type SkillFile = { path: string; role: string; bytes: number; script: boolean; always: boolean };

export type SkillDelivery = { id: TargetKey; enabled: boolean; kind: 'file' | 'mcp'; where: string };

export type SkillDetail = {
  skill: SkillItem;
  bodyHtml: string;
  files: SkillFile[];
  totalBytes: number;
  delivery: SkillDelivery[];
  rulesVersion: string;
  folder: string;
  usage: { calls: number; lastUsed: string | null };
};

export type PromptsData = { prompts: PromptItem[]; enabled: TargetKey[] };

export type AgentsData = { agents: AgentItem[]; enabled: TargetKey[] };

export type ChangeItem = { kind: 'added' | 'changed' | 'removed'; text: string };

export type Release = { tag: string; ago: string; hash: string; latest: boolean; items: ChangeItem[] };

export type MatrixCell = { version: string | null; state: 'drift' | 'synced' | 'error' | 'none'; drift: number };

export type VersionsData = {
  latest: string;
  releasedAgo: string | null;
  workspaces: { id: string; version: string | null }[];
  machines: string[];
  matrix: { id: string; cells: MatrixCell[] }[];
  counts: { rules: number; skills: number; prompts: number };
  distribution: { version: string; workspaces: number; machines: number }[];
  releases: Release[];
};

export type { SwitchRule, SwitchSkill } from '@acc/server-client/browser';
export type { McpData, LibraryToolRow as ToolRow, LibraryToolsResponse as ToolsData } from '@acc/server-client/browser';
