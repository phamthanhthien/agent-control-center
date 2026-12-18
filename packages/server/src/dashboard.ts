/*
 * Payloads of the dashboard view routes (GET /api/v1/overview and GET /api/v1/hooks/health).
 * This file holds types only, so browser code (apps/dashboard) can import it without pulling in Node modules.
 * The shaping lives in the CLI package, which this one cannot import; the host injects it as DashboardServices.
 */

/* Row types of other dashboard reads, re-exported (types only) so browser code gets them through @acc/server-client/browser. */
export type {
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
  ThreadsData,
  TimelineTurn,
  TokenCounts,
} from '@acc/db';

export type OverviewRepoStatus = 'drift' | 'synced' | 'running' | 'error' | 'disabled';
export type BudgetLevel = 'ok' | 'warn' | 'over';

/** Cached context-budget total of one workspace: the adapter with the largest estimate. */
export interface OverviewBudget {
  agentId: string;
  total: number;
  level: BudgetLevel;
  computedAt: string;
}

export interface OverviewRepo {
  id: string;
  status: OverviewRepoStatus;
  drift: number;
  /** Rules that resolve to on for this workspace. */
  rulesOn: number;
  lastSyncAt: string | null;
  /** Null until the workspace has been measured once. */
  budget: OverviewBudget | null;
}

export type OverviewFeedItem =
  | { kind: 'run'; id: string; at: string; ok: boolean; workspaceId: string; files: number; rulesVersion: string }
  | { kind: 'session'; id: string; at: string; tool: string; repo: string; gotRules: boolean; calls: number }
  | { kind: 'switch'; id: string; at: string; workspaceId: string | null; to: 'on' | 'off' | 'inherit' };

/** Everything the Overview page renders, already reduced on the server. */
export interface OverviewReport {
  nowMs: number;
  rulesVersion: string | null;
  machineId: string | null;
  repos: OverviewRepo[];
  /** Open drift: files still differing from what ACC wrote, and the workspaces they are in. */
  drift: { files: number; repos: string[] };
  /** Tools whose hooks are installed but never fired, with the workspaces affected. */
  silentHooks: { tool: string; repos: string[] }[];
  /** Sessions whose last activity is in the last 7 local days. */
  week: { sessions: number; withRules: number; locked: number };
  rules: { total: number; shared: number };
  /** Newest first, at most 8: sync runs, sessions and switch changes. */
  feed: OverviewFeedItem[];
}

export type HookRowStatus = 'ok' | 'bad' | 'off';

/** One row of the hook health table (`acc hooks status`), for the tools switched on. */
export interface HookHealthRow {
  tool: string;
  repo: string;
  /** Kiro only: IDE and kiro-cli are reported as separate rows. */
  surface: 'ide' | 'cli' | null;
  scope: 'workspace' | 'user' | null;
  lastSeenAt: string | null;
  p95Ms: number | null;
  status: HookRowStatus;
  /** Dictionary key suffix for the "what to do" cell. */
  todo: 'none' | 't1' | 't2' | 't3' | 't4' | 't5' | 't6';
  problem: string | null;
}

export interface HookHealthReport {
  rows: HookHealthRow[];
}

/** One rule as the rule page shows it. `body` and `frontmatter` are the raw file text. */
export interface RuleDetailReport {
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
  /** Relative to the ACC root, forward slashes. */
  path: string;
  /** `vscode://file/...` link that opens the source file. */
  editorUrl: string;
  frontmatter: string;
  body: string;
  /** Enabled targets this rule is rendered for. */
  applied: string[];
  /** The folder the rule file is in (its group on the Rules list). */
  group: string;
  rulesVersion: string;
  /** What each adapter would write for the rule (preview only). */
  outputs: Record<'cursor' | 'kiro' | 'claude' | 'codex' | 'agents', { path: string; note: string; content: string }>;
  /** One row per target: how it is rendered and where the output goes. */
  targetRows: {
    id: string;
    enabled: boolean;
    renderedAs: string;
    renderedMono: string;
    output: string;
    outputMono: boolean;
  }[];
  /** Per workspace: how the rule gets there (file or MCP) and the sync state. */
  workspaces: { id: string; via: 'file' | 'mcp' | null; status: 'drift' | 'synced' | 'error' | 'none'; drift: number }[];
  receiving: number;
  checks: { ok: boolean; text: string; mono?: string; after?: string }[];
  /** The last commits that touched the rule file. */
  history: { hash: string; ago: string; subject: string; added: number | null; removed: number | null }[];
}

export interface SkillFileReport {
  path: string;
  role: 'instructions' | 'template' | 'script' | 'reference' | 'asset';
  bytes: number;
}

/** One skill, loaded on demand: the body and file list are too big to ship with the switch list. */
export interface SkillDetailReport {
  name: string;
  description: string;
  invocation: 'auto' | 'manual';
  tags: string[];
  scope: string;
  path: string;
  editorUrl: string;
  body: string;
  files: SkillFileReport[];
  totalBytes: number;
  group: string;
  rulesVersion: string;
  /** The folder of the skill on disk. */
  folder: string;
  /** How each target receives the skill: a file it is written to, or the MCP tool. */
  delivery: { id: string; enabled: boolean; kind: 'file' | 'mcp'; where: string }[];
  usage: { calls: number; lastUsed: string | null };
}

export interface SwitchChangeInput {
  kind: 'rule' | 'skill';
  id: string;
  workspaceId: string | null;
  state: 'on' | 'off' | 'inherit';
}

export type ApplySwitchesReport =
  | {
      ok: true;
      /** Changes that altered a stored state. */
      applied: number;
      syncs: { workspaceId: string; ok: boolean; message: string }[];
    }
  /** The batch was rejected as a whole: nothing was written or synced. */
  | { ok: false; errors: string[] };

/** One workspace's session-content switch and what is stored for it (Settings > Privacy). */
export interface PrivacyContentRow {
  workspace: string;
  on: boolean;
  sessions: number;
  records: number;
  bytes: number;
  oldest: string | null;
}

/** Settings > Privacy: the machine telemetry switch and the per-workspace session-content switches. */
export interface PrivacyData {
  telemetry: boolean;
  content: PrivacyContentRow[];
  /** Where stored content lives, with the home folder written as `~`. */
  contentDir: string;
}

export type PrivacyChangeResult = { ok: true } | { ok: false; error: string };

/** Settings > Paths & database and Settings > About: read-only facts about this install and machine. */
export interface SystemData {
  /** Database file, home folder written as `~`. */
  dbPath: string;
  /** Kind and size of the database file, or null when it does not exist yet. */
  dbInfo: string | null;
  registryPath: string | null;
  registryContents: string[];
  /** `N rules · N skills · N prompts`, or null without a registry. */
  counts: string | null;
  machine: { hostname: string; os: string; machineId: string; node: string; detectedOn: string | null } | null;
  /** Version of the installed acc package. */
  version: string;
  rulesVersion: string | null;
  spec: string | null;
}

/** View readers the host injects. Each resolves null when it cannot answer; the route then says 503. */
export interface DashboardServices {
  overview(): Promise<OverviewReport | null>;
  hookHealth(): Promise<HookHealthReport | null>;
  /** Null when no such rule exists. */
  ruleDetail(id: string): Promise<RuleDetailReport | null>;
  /** Null when no such skill exists. */
  skillDetail(name: string): Promise<SkillDetailReport | null>;
  /** Validates the whole batch, writes it in one transaction, then syncs the affected workspaces. */
  applySwitches(changes: SwitchChangeInput[]): Promise<ApplySwitchesReport>;
  /** Telemetry and session-content switches. Null when the database is missing. */
  privacy(): Promise<PrivacyData | null>;
  /** Same as `acc content on|off --workspace <id>`. */
  setContent(workspaceId: string, on: boolean): Promise<PrivacyChangeResult>;
  /** Same as `acc telemetry on|off`. */
  setTelemetry(on: boolean): Promise<PrivacyChangeResult>;
  /** Paths, machine and build facts for Settings > Paths & database and About. */
  system(): Promise<SystemData>;
}

/*
 * Library switch list (GET /api/v1/library/switches). The CLI package shapes it (`switch-data.ts`) and re-exports
 * these types, so the server, apps/web and apps/dashboard read one definition.
 */

export type SwitchChoice = 'on' | 'off' | 'inherit';
export interface ArtifactResult {
  on: boolean;
  decidedBy: 'locked' | 'workspace' | 'global' | 'default' | 'scope';
}
export type ResolveTable = Record<SwitchChoice, Record<SwitchChoice, ArtifactResult>>;

export interface SwitchRowBase {
  kind: 'rule' | 'skill';
  id: string;
  title: string;
  locked: boolean;
  /** The artifact default (`enabled` frontmatter). */
  defaultOn: boolean;
  /** Set for a project rule: the only workspace it can be on in. */
  projectWorkspace?: string;
  /** Global choice, or inherit. */
  global: SwitchChoice;
  /** Key into `SwitchData.tables`. */
  tableKey: string;
  workspaces: { id: string; choice: SwitchChoice }[];
  description: string;
  sourcePath: string;
}

export interface SwitchRule extends SwitchRowBase {
  /** ACC locked, Shared, or the folder of a repo-specific set (rules that ship with `enabled: false`). */
  group: { kind: 'locked' } | { kind: 'shared' } | { kind: 'repo'; name: string } | { kind: 'workspace'; id: string };
  activation: string;
  globs: string[];
}

export interface SpeckitSkillInfo {
  /** `core` or the extension id. */
  source: string;
  /** Repos that have the skill, with Spec Kit's version there. How each tool receives it is in `SwitchData.speckit.delivery`. */
  repos: { id: string; version: string | null }[];
}

export interface SwitchSkill extends SwitchRowBase {
  invocation: string;
  /** Set for a Spec Kit skill. Spec Kit owns the files; the switch only hides ACC's copy and the MCP entry. */
  speckit?: SpeckitSkillInfo;
}

export interface SpeckitRepoState {
  id: string;
  installed: boolean;
  version: string | null;
  integrations: string[];
  skills: number;
}

export interface SwitchHistoryItem {
  id: string;
  kind: 'rule' | 'skill';
  at: string;
  to: 'on' | 'off' | 'inherit';
  workspaceId: string | null;
}

export interface SwitchData {
  workspaces: { id: string; path: string | null }[];
  rules: SwitchRule[];
  skills: SwitchSkill[];
  history: SwitchHistoryItem[];
  /** Result tables by `tableKey`. */
  tables: Record<string, ResolveTable>;
  speckit: {
    repos: SpeckitRepoState[];
    extensions: string[];
    /** Per repo: how each enabled tool receives a Spec Kit skill there. The same for every skill of that repo. */
    delivery: Record<string, { tool: string; how: 'native (Spec Kit)' | 'native (ACC)' | 'MCP' }[]>;
  };
}

/** A page of `SwitchData` with a slice of the skills. Rules, history and the rest are small and always whole. */
export interface SwitchDataPage extends SwitchData {
  skillsTotal: number;
  skillsOffset: number;
}

/** MCP servers, hooks and lint (GET /api/v1/integrations/mcp). */
export interface McpAdapterCol {
  id: string;
  short: string;
  name: string;
  on: boolean;
}

export interface McpServerRow {
  id: string;
  enabled: boolean;
  transport: 'stdio' | 'http';
  command: string;
  env: string[];
  profiles: string[];
  scopeUser: boolean;
  source: boolean;
  delivery: boolean[];
  lint: string | null;
}

export interface HookRow {
  name: string;
  command: string;
  event: string;
  canonical: string;
  drift: number;
}

export interface HookAdapterRow {
  short: string;
  name: string;
  path: string;
  on: boolean;
  hooks: number;
  drift: number;
}

export interface McpData {
  adapters: McpAdapterCol[];
  servers: McpServerRow[];
  hooks: HookRow[];
  hookAdapters: HookAdapterRow[];
  lint: { file: string; message: string }[];
}

export type {
  InstalledCheck,
  InstalledRow,
  InstallKind,
  MatrixState,
  PackageResult,
  PackageServices,
  PackageSource,
  TrashRow,
  UpdateView,
  VersionsData,
} from './packages.js';

export type {
  InstallClash,
  InstallConfirmRequest,
  InstallPreview,
  InstallPreviewItem,
  InstallPrepareInput,
  InstallResultView,
  InstallSafety,
  InstallServices,
} from './install.js';
