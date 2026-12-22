import { LAUNCH_TOOLS, activeTeamId, buildLaunchFlags, listTeams, loadRoleOverrides, mergeTiers, resolveRoles, setActiveTeam, contentHash } from '@acc/core';
import { sessionGraph } from '@acc/db';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import {
  type BudgetThresholds,
  loadConfig,
  loadHooks,
  loadMcpServers,
  loadProfiles,
  loadRegistry,
  loadRegistryWithHomes,
  loadTools,
  machineHomes,
  readToolState,
  ToolRegistryError,
  toolEnabled,
  type ToolDef,
} from '@acc/core';
import {
  closeDatabase,
  openDatabase,
  exportJson,
  exportMarkdown,
  readActiveWorkspaceIds,
  readBudgetThresholds,
  readBudgetTrend,
  readUsageInsights,
  readAllWorkspaceTools,
  readDashboardSnapshot,
  readHandoffSwitchesCore,
  readRepoHandoffCore,
  readSessionHandoffCore,
  readThreadsCore,
  readMemoryDetail,
  readMemoryList,
  readMemorySettings,
  readRepoMemory,
  readSessionRecalls,
  readRecentSessionEntries,
  readSessionEventsPage,
  readSessionDetailCore,
  readSessionSummary,
  readSessionsPageCore,
  sessionsWatermark,
  readSidebarUsageToday,
  readWorkspacesCore,
  readTelemetryToday,
  type AccDatabase,
  type BudgetTrendPoint,
  type UsageInsights,
  type UsageRange,
  type DashboardSnapshot,
  type HandoffCard,
  type HandoffSwitches,
  type ThreadsData,
  type MemoryDetailData,
  type MemoryListData,
  type MemoryParams,
  type MemorySettingsData,
  type RepoMemoryData,
  type SessionRecalls,
  type SessionDetailData,
  type SessionEventsPage,
  type SessionSummary,
  type SessionsPageCore,
  type SessionsParams,
  type SidebarUsageData,
  type ViewState,
  type WorkspacesCore,
} from '@acc/db';
import { withReadCache, type ReadCache } from './read-cache.js';

import type { McpData, SwitchDataPage } from './dashboard.js';
import { findDocsDir, moduleStartDir, readDocFiles, type DocFile } from './docs-files.js';

export type HealthLevel = 'ok' | 'warn' | 'fail';

export interface HealthCheck {
  level: HealthLevel;
  text: string;
}

export interface HealthReport {
  checks: HealthCheck[];
  counts: Record<HealthLevel, number>;
  ranAt: string;
  facts: { workspaces: number; sessionsToday: number; mcpCallsToday: number; openDrift: number };
}

export interface ShellReport {
  driftCount: number;
  machines: { id: string; platform: string; current: boolean }[];
  rulesVersion: string | null;
  workspaceIds: string[];
  machineNames: string[];
  acp: boolean;
  /** Ids switched on in acc.config.yaml, in file order. The web adapter orders them for display. */
  enabledTargets: string[];
  usage: SidebarUsageData;
}

export interface SearchEntryReport {
  group: 'k_page' | 'k_rule' | 'k_skill' | 'k_prompt' | 'k_agent' | 'k_ws' | 'k_session';
  icon: 'home' | 'messages' | 'folder' | 'gitcompare' | 'settings' | 'laptop' | 'book' | 'wand' | 'term' | 'bot';
  label: string;
  href: string;
  meta: string;
}

export interface LibraryPromptItem {
  id: string;
  title: string;
  description: string;
  path: string;
  body: string;
  args: string[];
}
interface TeamPreview {
  workspaces: string[];
  workspace: string;
  teams: string[];
  active: string | null;
  selected: string | null;
  digest: string;
  roles: (LibraryAgentItem & { models: { tool: string; model: string; warning: string | null }[] })[];
}
export interface LibraryAgentItem {
  position?: string | null;
  name: string;
  description: string;
  tools: string[];
  model: string | null;
  path: string;
  body: string;
}
export interface LibraryPrompts {
  prompts: LibraryPromptItem[];
  enabled: string[];
}
export interface LibraryAgents {
  agents: LibraryAgentItem[];
  enabled: string[];
}

export interface LibraryToolRow {
  id: string;
  name: string;
  description: string;
  version: string;
  kinds: ToolDef['kinds'];
  defaultOn: boolean;
  install: { method: ToolDef['install']['method']; package: string | null };
  installed: string | null;
  mcp: { target: string; transport: 'stdio' | 'http'; gateway: boolean } | null;
  workspaces: { id: string; on: boolean }[];
}
export interface BudgetTrend {
  workspaceId: string;
  trend: Record<string, BudgetTrendPoint[]>;
}
export interface MemoryExportBody {
  format: 'json' | 'md';
  body: string;
}

export interface LibraryTools {
  tools: LibraryToolRow[];
  workspaceCount: number;
  error: string | null;
}

type Registry = ReturnType<typeof loadRegistry>;
type AccConfig = ReturnType<typeof loadConfig>;

/** The registry and config facts the dashboard shows, without bodies. One read replaces per-page registry scans. */
export interface CatalogReport {
  root: string;
  rulesVersion: string | null;
  defaultContent: string;
  defaultDelivery: string;
  targets: { id: string; use: string; enabled: boolean; options?: Record<string, unknown> }[];
  rules: { id: string; title: string; activation: string; globs: string[]; scope: string; critical: boolean; locked: boolean }[];
  skills: { name: string; description: string; invocation: string }[];
  prompts: { id: string; title: string }[];
  agents: { name: string; description: string; model: string | null }[];
  mcp: { id: string; transport: 'http' | 'stdio'; detail: string }[];
  hooks: { event: string; command: string }[];
  profiles: string[];
}

/** Shape the catalog from an already loaded registry and config; MCP servers, hooks and profiles are read here. */
export function buildCatalogReport(root: string, registry: Registry, config: AccConfig): CatalogReport {
  return {
    root,
    rulesVersion: config.rulesVersion ?? null,
    defaultContent: config.defaults.contentMode,
    defaultDelivery: config.defaults.delivery,
    targets: config.targets.map((target) => ({
      id: target.id,
      use: target.use,
      enabled: target.enabled,
      ...(target.options ? { options: target.options } : {}),
    })),
    rules: registry.rules.map((rule) => ({
      id: rule.id,
      title: rule.title,
      activation: rule.activation,
      globs: rule.globs ?? [],
      scope: rule.scope,
      critical: rule.critical,
      locked: rule.locked,
    })),
    skills: registry.skills.map((skill) => ({ name: skill.name, description: skill.description, invocation: skill.invocation })),
    prompts: registry.prompts.map((prompt) => ({ id: prompt.id, title: prompt.title })),
    agents: registry.agents.map((agent) => ({ name: agent.name, description: agent.description, model: agent.model ?? null })),
    mcp: loadMcpServers(root).map((server) => ({
      id: server.id,
      transport: server.url ? ('http' as const) : ('stdio' as const),
      detail: server.url ?? [server.command, ...(server.args ?? [])].filter(Boolean).join(' '),
    })),
    hooks: loadHooks(root).map((hook) => ({ event: hook.event, command: hook.command })),
    profiles: Object.keys(loadProfiles(root)),
  };
}

/** The read side of the server. Each call is one request; nothing is cached yet. */
export interface ReadServices {
  team(workspace?: string, team?: string, apply?: string): Promise<TeamPreview | null>;
  summary(): Promise<DashboardSnapshot>;
  shell(): Promise<ShellReport>;
  health(): Promise<HealthReport>;
  search(): Promise<SearchEntryReport[]>;
  /** One page of the Sessions list (database part; hook health stays with the caller). Null when there is no database yet. */
  sessionsPage(params: SessionsParams): Promise<SessionsPageCore | null>;
  /** One session without its events. Null when the session does not exist. */
  sessionSummary(id: string): Promise<SessionSummary | null>;
  /** One session with turns, timeline rows, stored content, files and debug events (the Session detail page). Null when missing. */
  sessionDetail(id: string): Promise<SessionDetailData | null>;
  /** One bounded page of a session's timeline rows after the `after` seq. Null when there is no database yet. */
  sessionEvents(id: string, after: number, limit: number): Promise<SessionEventsPage | null>;
  /** Digest of the whole sessions table, for the live poller. */
  sessionGraph(id: string): Promise<ReturnType<typeof sessionGraph>>;
  sessionsStamp(): Promise<{ stamp: string } | null>;
  /** Workspace rows, runs, drift and per-target counts computed in SQL. With an id, only that workspace's rows. Null when there is no database yet. */
  workspaces(workspaceId?: string): Promise<WorkspacesCore | null>;
  /** Rule and skill switches for the Library pages, with a slice of the skills. Null when the host injected no reader. */
  switches(offset: number, limit: number): Promise<SwitchDataPage | null>;
  /** Registry and config summary for the Monitor, Search and Settings pages. Null when the registry cannot be read. */
  catalog(): Promise<CatalogReport | null>;
  /** Prompts with bodies and placeholder names, plus the enabled targets. Null when the registry cannot be read. */
  libraryPrompts(): Promise<LibraryPrompts | null>;
  /** Subagents with bodies, plus the enabled targets. Null when the registry cannot be read. */
  libraryAgents(): Promise<LibraryAgents | null>;
  /** Tool registry rows with machine state and per-workspace switches. A registry file that fails validation becomes error. */
  libraryTools(): Promise<LibraryTools | null>;
  /** One tab of memories with the URL filters (page size 50). Null when the database cannot be read. */
  memoryList(params: MemoryParams): Promise<MemoryListData | null>;
  /** One memory with versions, sources and related memories. Null when missing or unreadable. */
  memoryDetail(id: string): Promise<MemoryDetailData | null>;
  memoryRepo(workspace: string): Promise<RepoMemoryData | null>;
  memorySettings(): Promise<MemorySettingsData | null>;
  memorySessionRecalls(sessionId: string): Promise<SessionRecalls | null>;
  /** The memory export body. Forgotten memories are never included. Null when there is no database. */
  memoryExport(format: 'json' | 'md', repo: string | undefined, all: boolean): Promise<MemoryExportBody | null>;
  /** The Insights tables for a range of local calendar days (also the source of the CSV export). Null when there is no database. */
  insights(range: UsageRange): Promise<UsageInsights | null>;
  /** The markdown files of docs/features in both languages (the Docs pages parse them). Empty when the repo has none. */
  docs(): Promise<{ files: DocFile[] }>;
  /** Context budget thresholds (defaults filled in). Null when there is no database. */
  budgetThresholds(): Promise<BudgetThresholds | null>;
  /** The 30-day budget snapshot trend of one workspace. Null when there is no database. */
  budgetTrend(workspaceId: string): Promise<BudgetTrend | null>;
  /** Target cards and the workspace matrix (Settings > AI tools). Null when the host injected no reader or it failed. */
  integrationsTargets(): Promise<object | null>;
  /** MCP servers, hooks and lint (Library > MCP and Hooks). Null when the host injected no reader or it failed. */
  integrationsMcp(): Promise<McpData | null>;
  /** Spec Kit install, constitutions and specs per workspace. Null when the host injected no reader or it failed. */
  speckit(): Promise<object | null>;
  /** Spec Kit extensions in the registry. Null when the host injected no reader or it failed. */
  speckitExtensions(): Promise<object | null>;
  /** The handoff card of the thread a session belongs to. Null when there is no database. */
  handoffSession(sessionId: string, workspaceId: string): Promise<HandoffCard | null>;
  /** The newest thread of a workspace. Null when there is no database. */
  handoffRepo(workspaceId: string): Promise<HandoffCard | null>;
  /** Every thread of the workspaces with handoff on, newest first. Null when there is no database. */
  threads(): Promise<ThreadsData | null>;
  /** Global and per-workspace handoff switches. Null when there is no database. */
  handoffSwitches(): Promise<HandoffSwitches | null>;
}

/** Integration page readers. The shaping lives in the CLI package, which this one cannot import; the host injects it. */
export interface IntegrationReaders {
  targets(dash: DashboardSnapshot): Promise<object>;
  mcp(dash: DashboardSnapshot): Promise<McpData>;
  speckit(dash: DashboardSnapshot): Promise<object>;
  extensions(): object;
}

export interface ReadServiceOptions {
  home: string;
  /** Registry root (the folder with acc.config.yaml). */
  root: string;
  /** `acc doctor` lines for the root; each is `ok|warn|fail <text>`. */
  doctor: () => string[];
  acp: () => boolean;
  /** Library switch data (shaped by the CLI package, which this one cannot import). Called with a skills offset and limit. */
  switches?: (offset: number, limit: number) => SwitchDataPage;
  integrations?: IntegrationReaders;
  now?: () => Date;
  /** Generation cache for the read results. Unset reads straight from the database and the registry every call. */
  cache?: ReadCache;
}

export function parseDoctorLines(lines: string[]): HealthCheck[] {
  return lines
    .filter((line) => line.trim().length > 0)
    .map((line) => {
      const match = /^(ok|warn|fail)\s+/.exec(line);
      const text = line.slice(match?.[0].length ?? 0);
      return match && !/[\r\n\u2028\u2029]/.test(text) ? { level: match[1] as HealthLevel, text } : { level: 'warn' as const, text: line };
    });
}

function readLocalMachine(home: string): { machineId: string; hostname: string; platform: string } | null {
  const file = path.join(home, 'machine.yaml');
  if (!existsSync(file)) return null;
  const text = readFileSync(file, 'utf8');
  const machineId = /^machineId:\s*(\S+)/m.exec(text)?.[1];
  if (!machineId) return null;
  return {
    machineId,
    hostname: /^hostname:\s*(.+)$/m.exec(text)?.[1]?.trim() ?? machineId,
    platform: /^platform:\s*(\S+)/m.exec(text)?.[1] ?? 'unknown',
  };
}

const TARGET_ORDER = ['cursor', 'kiro', 'agents-md', 'claude-code', 'codex'];

/** Enabled targets in the fixed display order the Library pages use. */
function orderedTargets(root: string): string[] {
  const on = new Set(enabledTargets(root));
  return TARGET_ORDER.filter((id) => on.has(id));
}

function relSource(root: string, file: string): string {
  return (path.isAbsolute(file) ? path.relative(root, file) : file).split(path.sep).join('/');
}

function enabledTargets(root: string): string[] {
  try {
    return loadConfig(path.join(root, 'acc.config.yaml'))
      .targets.filter((target) => target.enabled)
      .map((target) => target.id);
  } catch {
    return [];
  }
}

export function createReadServices(options: ReadServiceOptions): ReadServices {
  const now = options.now ?? (() => new Date());
  const file = path.join(options.home, 'acc.db');
  /** One short connection per call, as the web app does today. A pooled connection comes with the cache slice. */
  async function withDb<T>(fn: (db: AccDatabase) => T | Promise<T>, fallback: T): Promise<T> {
    if (!existsSync(file)) return fallback;
    // With a cache the read opens read-only and without migrating: a migrating open writes, which moves PRAGMA data_version
    // and would invalidate the cache on every call. The server migrated the file when it started.
    const db = openDatabase(file, options.cache ? { migrate: false, readOnly: true } : {});
    try {
      return await fn(db);
    } catch {
      return fallback;
    } finally {
      closeDatabase(db);
    }
  }
  /** A memory view read: null when the database is missing or the query failed (the view answered its empty value). */
  function viewOf<T>(read: (db: AccDatabase, state: ViewState) => T): Promise<T | null> {
    return withDb((db) => {
      const state: ViewState = { fallback: false };
      const result = read(db, state);
      return state.fallback ? null : result;
    }, null);
  }
  const empty: DashboardSnapshot = { repos: [], runs: [], events: [] };
  const summary = () => withDb((db) => readDashboardSnapshot(db), empty);
  /** Run an injected integration reader with the current dashboard snapshot; null when absent or failing. */
  async function integration<T extends object>(read: (readers: IntegrationReaders, dash: DashboardSnapshot) => Promise<T> | T): Promise<T | null> {
    if (!options.integrations) return null;
    try {
      return await read(options.integrations, await summary());
    } catch {
      return null;
    }
  }

  const services: ReadServices = {
    summary,
    sessionsPage: (params) => withDb((db) => readSessionsPageCore(db, params, now().getTime()), null),
    sessionSummary: (id) => withDb((db) => readSessionSummary(db, id, now().getTime()), null),
    sessionDetail: (id) => withDb((db) => readSessionDetailCore(db, options.home, id, now().getTime()), null),
    sessionEvents: (id, after, limit) => withDb((db) => readSessionEventsPage(db, options.home, id, after, limit), null),
    sessionGraph: (id) => withDb((db) => sessionGraph(db, id), null),
    sessionsStamp: () => withDb((db) => ({ stamp: sessionsWatermark(db) }), null),
    workspaces: (workspaceId) => withDb((db) => readWorkspacesCore(db, { workspaceId }), null),
    async switches(offset, limit) {
      if (!options.switches) return null;
      try {
        return options.switches(offset, limit);
      } catch {
        return null;
      }
    },
    async catalog() {
      try {
        return buildCatalogReport(options.root, loadRegistry(options.root), loadConfig(path.join(options.root, 'acc.config.yaml')));
      } catch {
        return null;
      }
    },
    async libraryPrompts() {
      try {
        const reg = loadRegistryWithHomes(options.root, machineHomes({ ACC_HOME: options.home }));
        const prompts = reg.prompts
          .map((p) => ({
            id: p.id,
            title: p.title,
            description: p.description,
            path: relSource(options.root, p.sourcePath),
            body: p.body.trimEnd(),
            args: [...new Set([...p.body.matchAll(/\{\{\s*([A-Za-z0-9_-]+)\s*\}\}/g)].map((m) => m[1] as string))],
          }))
          .sort((a, b) => a.id.localeCompare(b.id));
        return { prompts, enabled: orderedTargets(options.root) };
      } catch {
        return null;
      }
    },
    async team(workspace, team, apply) {
      const workspaces = await withDb((db) => readActiveWorkspaceIds(db), [] as string[]);
      const id = workspace ?? workspaces[0];
      if (!id || !workspaces.includes(id)) return null;
      const env = { ACC_HOME: options.home };
      const overrides = loadRoleOverrides(env);
      if (overrides.error) return null;
      const active = activeTeamId(overrides.data, id);
      const selected = team ?? active;
      const files = listTeams(env).flatMap((file) => (file.data ? [file.data] : []));
      const file = files.find((t) => t.id === selected);
      if (selected && !file) return null;
      const agents = loadRegistry(options.root).agents;
      const resolved = resolveRoles(agents, overrides.data, id, file);
      if (resolved.issues.some((i) => i.severity !== 'warn')) return null;
      const tiers = mergeTiers(overrides.data?.tiers, file?.tiers);
      const roles = resolved.roles.map((r) => {
        const source = agents.find((a) => a.name === r.name);
        return {
          name: r.name,
          description: r.description,
          position: r.position,
          model: r.model,
          tools: r.tools,
          body: r.body,
          path: source ? relSource(options.root, source.sourcePath) : (r.sources.prompt ?? 'team'),
          models: LAUNCH_TOOLS.map((tool) => {
            const flags = buildLaunchFlags(r, tool, { tiers });
            return { tool, model: flags.effective.model ?? 'inherit', warning: flags.warnings.find((w) => w.code === 'tier-unmapped')?.message ?? null };
          }),
        };
      });
      const digest = contentHash(JSON.stringify([id, selected, file, roles]));
      if (apply !== undefined) {
        if (!file || digest !== apply) return null;
        setActiveTeam(file.id, { workspaceId: id, env });
      }
      return { workspaces, workspace: id, teams: files.map((t) => t.id), active: apply ? selected : active, selected, digest, roles };
    },
    async libraryAgents() {
      try {
        const reg = loadRegistry(options.root);
        const agents = reg.agents
          .map((a) => ({
            name: a.name,
            position: a.position ?? null,
            description: a.description,
            tools: a.tools,
            model: a.model ?? null,
            path: relSource(options.root, a.sourcePath),
            body: a.body.trimEnd(),
          }))
          .sort((a, b) => a.name.localeCompare(b.name));
        return { agents, enabled: orderedTargets(options.root) };
      } catch {
        return null;
      }
    },
    async libraryTools() {
      let defs: ToolDef[];
      try {
        defs = loadTools(options.root);
      } catch (error) {
        if (error instanceof ToolRegistryError) return { tools: [], workspaceCount: 0, error: error.message };
        return null;
      }
      const state = readToolState(options.home).tools;
      const stored: Record<string, Record<string, boolean>> = {};
      const ids = await withDb((db) => {
        for (const row of readAllWorkspaceTools(db)) (stored[row.workspaceId] ??= {})[row.toolId] = row.enabled;
        return readActiveWorkspaceIds(db);
      }, [] as string[]);
      const tools = defs.map<LibraryToolRow>((def) => ({
        id: def.id,
        name: def.name,
        description: def.description,
        version: def.version,
        kinds: def.kinds,
        defaultOn: def.default,
        install: { method: def.install.method, package: def.install.package ?? null },
        installed: state[def.id]?.version ?? null,
        mcp: def.mcp
          ? {
              target: def.mcp.url ?? [def.mcp.command, ...def.mcp.args].filter(Boolean).join(' '),
              transport: def.mcp.url ? 'http' : 'stdio',
              gateway: def.mcp.gateway,
            }
          : null,
        workspaces: ids.map((id) => ({ id, on: toolEnabled(def, stored[id] ?? {}) })),
      }));
      return { tools, workspaceCount: ids.length, error: null };
    },
    insights: (range) => withDb((db) => readUsageInsights(db, range), null),
    docs: async () => ({ files: readDocFiles(findDocsDir([options.root, moduleStartDir(), process.cwd()])) }),
    budgetThresholds: () => withDb((db) => readBudgetThresholds(db), null),
    budgetTrend: (workspaceId) => withDb((db) => ({ workspaceId, trend: readBudgetTrend(db, workspaceId, now()) }), null),
    integrationsTargets: () => integration((readers, dash) => readers.targets(dash)),
    integrationsMcp: () => integration((readers, dash) => readers.mcp(dash)),
    speckit: () => integration((readers, dash) => readers.speckit(dash)),
    speckitExtensions: () => integration((readers) => readers.extensions()),
    handoffSession: (sessionId, workspaceId) => withDb((db) => readSessionHandoffCore(db, sessionId, workspaceId, now().getTime()), null),
    handoffRepo: (workspaceId) => withDb((db) => readRepoHandoffCore(db, workspaceId, now().getTime()), null),
    threads: () => withDb((db) => readThreadsCore(db, now().getTime()), null),
    handoffSwitches: () => withDb((db) => readHandoffSwitchesCore(db), null),
    memoryList: (params) => viewOf((db, state) => readMemoryList(db, params, state)),
    memoryDetail: (id) => viewOf((db, state) => readMemoryDetail(db, id, state)),
    memoryRepo: (workspace) => viewOf((db, state) => readRepoMemory(db, workspace, state)),
    memorySettings: () => viewOf((db, state) => readMemorySettings(db, options.home, state)),
    memorySessionRecalls: (sessionId) => viewOf((db, state) => readSessionRecalls(db, sessionId, state)),
    memoryExport: (format, repo, all) =>
      withDb((db) => {
        const filter = { workspace: repo, includeInactive: all };
        const body = format === 'json' ? `${JSON.stringify(exportJson(db, filter), null, 2)}\n` : exportMarkdown(db, filter);
        return { format, body };
      }, null),
    async shell() {
      const [data, usage] = await Promise.all([
        summary(),
        withDb((db) => readSidebarUsageToday(db, now()), { agents: [], turns: 0, tokens: null } as SidebarUsageData),
      ]);
      const local = readLocalMachine(options.home);
      const ids = new Set(data.runs.map((run) => run.machineId));
      if (local) ids.add(local.machineId);
      const machines = [...ids].map((id) => ({ id, platform: local?.machineId === id ? local.platform : 'unknown', current: local?.machineId === id }));
      machines.sort((a, b) => Number(b.current) - Number(a.current) || a.id.localeCompare(b.id));
      let rulesVersion: string | null = null;
      try {
        rulesVersion = /^rulesVersion:\s*(\S+)/m.exec(readFileSync(path.join(options.root, 'acc.config.yaml'), 'utf8'))?.[1] ?? null;
      } catch {
        rulesVersion = null;
      }
      return {
        driftCount: data.repos.reduce((sum, repo) => sum + repo.drift, 0),
        machines,
        rulesVersion,
        workspaceIds: data.repos.map((repo) => repo.id),
        machineNames: [...ids, ...(local && local.hostname !== local.machineId ? [local.hostname, local.hostname.replace(/\.local$/, '')] : [])],
        acp: options.acp(),
        enabledTargets: enabledTargets(options.root),
        usage,
      };
    },
    async health() {
      let lines: string[];
      try {
        lines = options.doctor();
      } catch (error) {
        lines = [`fail ${error instanceof Error ? error.message : 'doctor failed'}`];
      }
      const checks = parseDoctorLines(lines);
      const counts: Record<HealthLevel, number> = { ok: 0, warn: 0, fail: 0 };
      for (const check of checks) counts[check.level]++;
      const data = await summary();
      const telemetry = await withDb((db) => readTelemetryToday(db, now()), { sessionsToday: 0, mcpCallsToday: 0 });
      return {
        checks,
        counts,
        ranAt: now().toISOString(),
        facts: {
          workspaces: data.repos.length,
          openDrift: data.events.filter((event) => !event.resolvedAt && event.detectedBy !== 'restored').length,
          ...telemetry,
        },
      };
    },
    async search() {
      const data = await summary();
      const drift = data.repos.reduce((sum, repo) => sum + repo.drift, 0);
      const pages: SearchEntryReport[] = [
        { group: 'k_page', icon: 'home', label: 'nav_overview', href: '/', meta: '' },
        { group: 'k_page', icon: 'messages', label: 'nav_sessions', href: '/sessions', meta: '' },
        { group: 'k_page', icon: 'messages', label: 'page_threads', href: '/threads', meta: '' },
        { group: 'k_page', icon: 'folder', label: 'nav_workspaces', href: '/workspaces', meta: '' },
        { group: 'k_page', icon: 'gitcompare', label: 'pal_drift', href: '/workspaces#drift', meta: drift ? `${drift} open` : '' },
        { group: 'k_page', icon: 'book', label: 'pal_rules', href: '/library/rules', meta: '' },
        { group: 'k_page', icon: 'wand', label: 'pal_skills', href: '/library/skills', meta: '' },
        { group: 'k_page', icon: 'settings', label: 'pal_health', href: '/settings/health', meta: '' },
        { group: 'k_page', icon: 'settings', label: 'pal_display', href: '/settings/display', meta: '' },
        { group: 'k_page', icon: 'laptop', label: 'set_machines', href: '/settings/machines', meta: '' },
        { group: 'k_page', icon: 'folder', label: 'set_homes', href: '/settings/homes', meta: '' },
      ];
      let registry: SearchEntryReport[] = [];
      try {
        const reg = loadRegistryWithHomes(options.root, machineHomes({ ACC_HOME: options.home }));
        registry = [
          ...reg.rules.map((rule) => ({
            group: 'k_rule' as const,
            icon: 'book' as const,
            label: rule.id,
            href: `/library/rules/${encodeURIComponent(rule.id)}`,
            meta: [rule.activation, rule.locked ? 'locked' : '', rule.critical ? 'critical' : ''].filter(Boolean).join(' · '),
          })),
          ...reg.skills.map((skill) => ({
            group: 'k_skill' as const,
            icon: 'wand' as const,
            label: skill.name,
            href: `/library/skills/${encodeURIComponent(skill.name)}`,
            meta: skill.invocation,
          })),
          ...reg.prompts.map((prompt) => ({
            group: 'k_prompt' as const,
            icon: 'term' as const,
            label: prompt.id,
            href: `/library/prompts#${prompt.id}`,
            meta: `/acc:${prompt.id}`,
          })),
          ...reg.agents.map((agent) => ({
            group: 'k_agent' as const,
            icon: 'bot' as const,
            label: agent.name,
            href: `/library/agents#${agent.name}`,
            meta: 'subagent',
          })),
        ];
      } catch {
        registry = [];
      }
      const repos = data.repos.map((repo) => ({
        group: 'k_ws' as const,
        icon: 'folder' as const,
        label: repo.id,
        href: `/workspaces/${encodeURIComponent(repo.id)}`,
        meta: repo.drift > 0 ? `drift ${repo.drift}` : 'synced',
      }));
      const sessions = (await withDb((db) => readRecentSessionEntries(db, 5), [] as { id: string; tool: string }[])).map((session) => ({
        group: 'k_session' as const,
        icon: 'messages' as const,
        label: session.id,
        href: `/sessions/${encodeURIComponent(session.id)}`,
        meta: session.tool,
      }));
      return [...pages, ...sessions, ...registry, ...repos];
    },
  };
  return options.cache ? withReadCache(services, options.cache) : services;
}
