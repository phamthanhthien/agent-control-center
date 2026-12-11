import 'server-only';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import {
  MEMORY_STATUSES,
  MEMORY_TYPES,
  closeDatabase,
  diffVersions,
  getMemory,
  getMemoryDetail,
  getProjectProfile,
  getPromotion,
  getReviews,
  reviewCandidates,
  injectUsage,
  listExtractRuns,
  listPromotionSuggestions,
  listPromotions,
  listUnassignedFolders,
  listMemories,
  listMemorySettings,
  listOpenConflicts,
  llmUsage,
  reviewUsage,
  type AutoReviewMode,
  type ReviewUsage,
  listRecentRecalls,
  memoryUsage,
  usedByAgents,
  type MemoryUsage,
  listVersions,
  memoryCounts,
  memoryDoctor,
  memorySettings,
  memoryWorkspaces,
  openDatabase,
  profileText,
  readGraph,
  readGraphMap,
  type AccDatabase,
  type ConflictView,
  type DiffPart,
  type ExtractRunRow,
  type GraphMap,
  type InjectUsageRow,
  type LlmReview,
  type LlmUsage,
  type MemoryCounts,
  type MemoryDoctor,
  type MemoryDetail,
  type MemoryFilter,
  type MemoryRow,
  type MemoryScope,
  type MemorySettings,
  type MemoryStatus,
  type PromotionRow,
  type PromotionSuggestion,
  type MemoryType,
  type RecallLogRow,
  type UnassignedFolder,
} from '@acc/db';

import { MEMORY_TABS, type MemoryTab } from '@/features/memory/lib/memory-shared';
import type { SessionRecalls } from '@/components/common/recall-list';
import { measureMemoryRead, type MemoryReadMeasurement } from './memory-read-measurement';

/* Read helpers for the Memory pages and the repo Memory tab. Server only. PRIVACY: nothing leaves the machine. */

export { MEMORY_TABS, type MemoryTab };
export const PAGE_SIZE = 50;

export interface MemoryParams {
  tab?: string;
  repo?: string;
  scope?: string;
  type?: string;
  status?: string;
  method?: string;
  tool?: string;
  pinned?: string;
  unassigned?: string;
  since?: string;
  q?: string;
  rtag?: string;
  page?: string;
}

export interface GraphRepoSummary {
  workspace: string;
  kinds: Record<string, number>;
  profile: string | null;
  manual: boolean;
  updatedAt: string | null;
}

export interface GraphTabData {
  /** The picture: entities, memories that name them, edges. */
  map: GraphMap;
  repos: GraphRepoSummary[];
  edges: number;
  links: { kind: string; src: string; dst: string }[];
}

export interface UsedByAgentsData {
  recalled: { id: string; text: string; type: string; usage: MemoryUsage }[];
  neverRecalled: { id: string; text: string; type: string; usage: MemoryUsage }[];
}

const NO_USED: UsedByAgentsData = { recalled: [], neverRecalled: [] };

export interface MemoryListData {
  nowMs: number;
  tab: MemoryTab;
  rows: MemoryRow[];
  total: number;
  page: number;
  pageSize: number;
  counts: MemoryCounts;
  repos: { workspace: string | null; count: number }[];
  /** Every registered repo, for the add, import and export forms. */
  allRepos: string[];
  tools: string[];
  filters: Required<Pick<MemoryParams, 'repo' | 'scope' | 'type' | 'status' | 'method' | 'tool' | 'pinned' | 'unassigned' | 'since' | 'q'>>;
  graph: GraphTabData | null;
  recalls: RecallLogRow[];
  /** Recall counts of the memories in the table, by memory id. */
  usage: Record<string, MemoryUsage>;
  /** Recall log tab: active memories agents were handed (most first) and the ones never handed out. */
  used: UsedByAgentsData;
  /** Pending, conflicting and stale ones are marked in the list. */
  proposedDeletes: number;
  /** To review tab: pairs of memories that contradict each other, or that ACC could not compare without an LLM. */
  conflicts: ConflictView[];
  /** To review tab: memories that name a file or package that is gone. */
  stale: MemoryRow[];
  /** To review tab: convention, decision and lesson memories seen in 3 or more sessions, to promote to a rule or skill draft. */
  promotions: PromotionSuggestion[];
  /** To review tab: the drafts memories were promoted to, newest first. */
  promoted: PromotedView[];
  /** To review tab: what the LLM review says about the waiting memories. */
  review: ReviewData;
}

/** The LLM's tag for a pending memory, with the text of the memory a `merge` points at. */
export interface ReviewView extends LlmReview {
  targetText: string | null;
}

/** To review tab: the LLM review of the waiting memories. */
export interface ReviewData {
  /** Review of each waiting memory that has a current one, by memory id. */
  byId: Record<string, ReviewView>;
  /** How many waiting memories carry each tag (`none`: not reviewed yet). Counted before the tag filter. */
  counts: Record<'keep' | 'merge' | 'rewrite' | 'reject' | 'none', number>;
  /** Pending memories a review would send now (not reviewed yet, repo with content on). */
  unreviewed: number;
  usage: LlmUsage[];
  /** Active tag filter. */
  tag: string;
}

export interface PromotedView extends PromotionRow {
  text: string;
}

function promotedViews(db: AccDatabase, workspace?: string): PromotedView[] {
  const out: PromotedView[] = [];
  for (const row of listPromotions(db, 20)) {
    const memory = getMemory(db, row.memoryId);
    if (workspace && memory?.originWorkspace !== workspace) continue;
    out.push({ ...row, text: memory?.text ?? '' });
  }
  return out;
}

function accHome(): string {
  return process.env.ACC_HOME ?? path.join(homedir(), '.acc');
}

function withDb<T>(operation: MemoryReadMeasurement['operation'], fn: (db: AccDatabase) => T, fallback: T): T {
  return measureMemoryRead(operation, (state) => {
    const file = path.join(accHome(), 'acc.db');
    if (!existsSync(file)) {
      state.fallback = true;
      return fallback;
    }
    state.connections += 1;
    const db = openDatabase(file);
    try {
      return fn(db);
    } catch {
      state.fallback = true;
      return fallback;
    } finally {
      closeDatabase(db);
    }
  });
}

const EMPTY_COUNTS: MemoryCounts = { all: 0, active: 0, pending: 0, archived: 0, superseded: 0, forgotten: 0, review: 0, pairs: 0 };

function oneOf<T extends string>(value: string | undefined, allowed: readonly T[]): T | undefined {
  return allowed.includes(value as T) ? (value as T) : undefined;
}

/** Date in `YYYY-MM-DD` to the start of that day, UTC. Anything else is ignored. */
function sinceOf(value: string | undefined): string | undefined {
  return value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00.000Z` : undefined;
}

function usedView(db: AccDatabase, workspace?: string): UsedByAgentsData {
  const view = usedByAgents(db, { workspace, limit: 30 });
  const flat = (rows: typeof view.recalled) => rows.map((row) => ({ id: row.memory.id, text: row.memory.text, type: row.memory.type, usage: row.usage }));
  return { recalled: flat(view.recalled), neverRecalled: flat(view.neverRecalled) };
}

function graphTab(db: AccDatabase, workspace?: string): GraphTabData {
  const view = readGraph(db);
  const byRepo = new Map<string, GraphRepoSummary>();
  const names = new Map(view.entities.map((entity) => [entity.id, entity]));
  for (const entity of view.entities) {
    const row = byRepo.get(entity.workspace) ?? { workspace: entity.workspace, kinds: {}, profile: null, manual: false, updatedAt: null };
    row.kinds[entity.kind] = (row.kinds[entity.kind] ?? 0) + 1;
    byRepo.set(entity.workspace, row);
  }
  for (const row of byRepo.values()) {
    const profile = getProjectProfile(db, row.workspace);
    row.profile = profile ? profileText(profile) : null;
    row.manual = Boolean(profile?.manualSummary?.trim());
    row.updatedAt = profile?.updatedAt ?? null;
  }
  const links = view.edges
    .filter((edge) => edge.kind.startsWith('shares_'))
    .slice(0, 60)
    .map((edge) => ({
      kind: edge.kind,
      src: names.get(edge.src)?.name ?? edge.src,
      dst: `${names.get(edge.dst)?.workspace ?? ''} · ${names.get(edge.dst)?.name ?? edge.dst}`,
    }));
  return {
    map: readGraphMap(db, { workspace }),
    repos: [...byRepo.values()].sort((a, b) => a.workspace.localeCompare(b.workspace)),
    edges: view.edges.length,
    links,
  };
}

/** The `/memory` page: one tab of memories, with the filters from the URL. */
export function readMemoryList(params: MemoryParams): MemoryListData {
  const tab = oneOf(params.tab, MEMORY_TABS) ?? 'all';
  const filters = {
    repo: params.repo ?? '',
    scope: oneOf(params.scope, ['global', 'repo'] as const) ?? '',
    type: oneOf(params.type, MEMORY_TYPES) ?? '',
    status: oneOf(params.status, MEMORY_STATUSES) ?? '',
    method: oneOf(params.method, ['user', 'agent', 'auto-rule', 'llm', 'import'] as const) ?? '',
    tool: params.tool ?? '',
    pinned: params.pinned === '1' ? '1' : '',
    unassigned: params.unassigned === '1' ? '1' : '',
    since: sinceOf(params.since) ? (params.since ?? '') : '',
    q: (params.q ?? '').slice(0, 200),
  };
  const page = Math.max(1, Number(params.page) || 1);
  const fallback: MemoryListData = {
    nowMs: Date.now(),
    tab,
    rows: [],
    total: 0,
    page,
    pageSize: PAGE_SIZE,
    counts: EMPTY_COUNTS,
    repos: [],
    allRepos: [],
    tools: [],
    filters,
    graph: null,
    recalls: [],
    usage: {},
    used: NO_USED,
    proposedDeletes: 0,
    conflicts: [],
    stale: [],
    promotions: [],
    promoted: [],
    review: { byId: {}, counts: { keep: 0, merge: 0, rewrite: 0, reject: 0, none: 0 }, unreviewed: 0, usage: [], tag: '' },
  };
  return withDb(
    'memory.list',
    (db) => {
      const filter: MemoryFilter = {
        workspace: filters.repo || undefined,
        scope: (filters.scope || undefined) as MemoryScope | undefined,
        type: (filters.type || undefined) as MemoryType | undefined,
        method: (filters.method || undefined) as MemoryFilter['method'],
        tool: filters.tool || undefined,
        pinned: filters.pinned ? true : undefined,
        includeUnassigned: filters.unassigned ? true : undefined,
        since: sinceOf(params.since),
        q: filters.q || undefined,
        limit: PAGE_SIZE,
        offset: (page - 1) * PAGE_SIZE,
      };
      let status: MemoryStatus[] = ['active', 'pending'];
      if (tab === 'archive') status = ['archived', 'superseded', 'forgotten'];
      if (filters.status) status = [filters.status as MemoryStatus];
      const list = tab === 'graph' || tab === 'recalls' ? { rows: [], total: 0 } : listMemories(db, { ...filter, status });
      let rows = list.rows;
      let total = list.total;
      let conflicts: ConflictView[] = [];
      let stale: MemoryRow[] = [];
      let review: ReviewData = fallback.review;
      if (tab === 'review') {
        // Waiting for a person. Pairs and stale memories have their own panels; the table keeps the unconfirmed ones and the deletes an agent asked for.
        const all = listMemories(db, { ...filter, status: ['active', 'pending'], limit: 500 }).rows;
        stale = all.filter((row) => row.stale);
        const waiting = all.filter((row) => (row.status === 'pending' && !row.conflict) || row.deleteProposedAt);
        const reviews = getReviews(
          db,
          waiting.map((row) => row.id)
        );
        const counts = { keep: 0, merge: 0, rewrite: 0, reject: 0, none: 0 };
        for (const row of waiting) counts[reviews.get(row.id)?.tag ?? 'none'] += 1;
        const rtag = oneOf(params.rtag, ['keep', 'merge', 'rewrite', 'reject', 'none'] as const) ?? '';
        const shown = rtag ? waiting.filter((row) => (reviews.get(row.id)?.tag ?? 'none') === rtag) : waiting;
        total = shown.length;
        rows = shown.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
        const byId: Record<string, ReviewView> = {};
        for (const row of rows) {
          const found = reviews.get(row.id);
          if (found) byId[row.id] = { ...found, targetText: found.targetId ? (getMemory(db, found.targetId)?.text ?? null) : null };
        }
        review = {
          byId,
          counts,
          unreviewed: reviewCandidates(db, { workspace: filters.repo || undefined }).length,
          usage: llmUsage(db),
          tag: rtag,
        };
        conflicts = listOpenConflicts(db).filter(
          (pair) => !filters.repo || pair.newer.originWorkspace === filters.repo || pair.older.originWorkspace === filters.repo
        );
      }
      const tools = (
        db.$sqlite.prepare('SELECT DISTINCT a.target_id AS tool FROM memory_sources s JOIN agent_sessions a ON a.id = s.session_id ORDER BY 1').all() as {
          tool: string;
        }[]
      ).map((row) => row.tool);
      return {
        ...fallback,
        rows,
        total,
        counts: memoryCounts(db, undefined, { includeUnassigned: Boolean(filters.unassigned) }),
        repos: memoryWorkspaces(db),
        allRepos: (db.$sqlite.prepare('SELECT id FROM workspaces ORDER BY id').all() as { id: string }[]).map((row) => row.id),
        tools,
        graph: tab === 'graph' ? graphTab(db, filters.repo || undefined) : null,
        recalls: tab === 'recalls' ? listRecentRecalls(db, { limit: 100, workspace: filters.repo || undefined }) : [],
        usage: Object.fromEntries(
          memoryUsage(
            db,
            rows.map((row) => row.id)
          )
        ),
        used: tab === 'recalls' ? usedView(db, filters.repo || undefined) : NO_USED,
        proposedDeletes: (
          db.$sqlite.prepare("SELECT COUNT(*) AS n FROM memories WHERE delete_proposed_at IS NOT NULL AND status IN ('active', 'pending')").get() as {
            n: number;
          }
        ).n,
        conflicts,
        stale,
        promotions: tab === 'review' ? listPromotionSuggestions(db, { workspace: filters.repo || undefined }) : [],
        promoted: tab === 'review' ? promotedViews(db, filters.repo || undefined) : [],
        review,
      };
    },
    fallback
  );
}

export interface VersionView {
  version: number;
  text: string;
  type: MemoryType;
  scope: MemoryScope;
  changedBy: string;
  reason: string | null;
  createdAt: string;
  /** Word diff against the previous version; null for the first one. */
  diff: DiffPart[] | null;
}

export interface MemoryDetailData extends Omit<MemoryDetail, 'versions'> {
  nowMs: number;
  versions: VersionView[];
  repos: string[];
  /** The rule or skill draft this memory was promoted to, or that it was dismissed from. */
  promotion: PromotionRow | null;
}

/** One memory with its versions (and diffs), sources, entities, recalls and related memories. */
export function readMemoryDetail(id: string): MemoryDetailData | null {
  return withDb<MemoryDetailData | null>(
    'memory.detail',
    (db) => {
      const detail = getMemoryDetail(db, id);
      if (!detail) return null;
      const asc = listVersions(db, detail.memory.id).sort((a, b) => a.version - b.version);
      const versions: VersionView[] = asc
        .map((row, index) => ({
          version: row.version,
          text: row.text,
          type: row.type,
          scope: row.scope,
          changedBy: row.changedBy,
          reason: row.reason,
          createdAt: row.createdAt,
          diff: index === 0 ? null : diffVersions(db, detail.memory.id, asc[index - 1]!.version, row.version),
        }))
        .reverse();
      const repos = (db.$sqlite.prepare('SELECT id FROM workspaces ORDER BY id').all() as { id: string }[]).map((row) => row.id);
      return { ...detail, nowMs: Date.now(), versions, repos, promotion: getPromotion(db, detail.memory.id) };
    },
    null
  );
}

export interface RepoMemoryData {
  workspace: string;
  nowMs: number;
  settings: MemorySettings;
  /** Hand-written summary when there is one, else the generated one. */
  profile: string | null;
  profileManual: string | null;
  /** What an agent working in this repo sees: the repo's memories plus the global ones. */
  rows: MemoryRow[];
  total: number;
  counts: MemoryCounts;
  recalls: RecallLogRow[];
  /** This repo, with what it shares with other repos, and the memories that name its entities. */
  graph: GraphMap;
}

export function readRepoMemory(workspace: string): RepoMemoryData {
  const fallback: RepoMemoryData = {
    workspace,
    nowMs: Date.now(),
    settings: { enabled: true, inject: false, llmProvider: null, dailyLlmLimit: 20, confirmedOnly: true, autoReview: 'off', reviewDailyLimit: 20 },
    profile: null,
    profileManual: null,
    rows: [],
    total: 0,
    counts: EMPTY_COUNTS,
    recalls: [],
    graph: { nodes: [], links: [], omitted: 0 },
  };
  return withDb(
    'memory.repo',
    (db) => {
      const list = listMemories(db, { visibleIn: workspace, status: ['active', 'pending'], limit: 100 });
      const profile = getProjectProfile(db, workspace);
      return {
        ...fallback,
        settings: memorySettings(db, workspace),
        profile: profile ? profileText(profile) || null : null,
        profileManual: profile?.manualSummary ?? null,
        rows: list.rows,
        total: list.total,
        counts: memoryCounts(db, workspace),
        recalls: listRecentRecalls(db, { limit: 15, workspace }),
        graph: readGraphMap(db, { workspace }),
      };
    },
    fallback
  );
}

/* ------------------------------------------------------------------ Settings → Memory */

export interface MemoryRepoSetting {
  workspaceId: string;
  enabled: boolean;
  inject: boolean;
  /** The repo's own choice, or null when it follows the global one. */
  llmProvider: string | null;
  dailyLlmLimit: number;
  /** The repo's own choice, or null when it follows the global one. */
  autoReview: AutoReviewMode | null;
  reviewDailyLimit: number;
}

export interface MemorySettingsData {
  nowMs: number;
  global: { enabled: boolean; llmProvider: string | null; dailyLlmLimit: number; confirmedOnly: boolean; autoReview: AutoReviewMode; reviewDailyLimit: number };
  repos: MemoryRepoSetting[];
  usage: LlmUsage[];
  /** Review calls per tool today, next to the review limit. */
  reviewUsage: ReviewUsage[];
  runs: ExtractRunRow[];
  /** Pairs and stale memories waiting in the review queue. */
  waiting: number;
  /** How much of the 4 KB session-start block each repo uses (handoff, profile, memory). */
  inject: InjectUsageRow[];
  /** Folders of imported sessions that belong to no registered repo. */
  unassigned: UnassignedFolder[];
  doctor: MemoryDoctor | null;
}

/** Extraction switches, today's LLM calls against the limits, and the last runs. */
export function readMemorySettings(): MemorySettingsData {
  const fallback: MemorySettingsData = {
    nowMs: Date.now(),
    global: { enabled: true, llmProvider: null, dailyLlmLimit: 20, confirmedOnly: true, autoReview: 'off', reviewDailyLimit: 20 },
    repos: [],
    usage: [],
    reviewUsage: [],
    runs: [],
    waiting: 0,
    inject: [],
    unassigned: [],
    doctor: null,
  };
  return withDb(
    'memory.settings',
    (db) => {
      const global = memorySettings(db, '*');
      const own = new Map(
        (
          db.$sqlite.prepare('SELECT workspace_id, llm_provider FROM memory_settings WHERE llm_provider IS NOT NULL').all() as {
            workspace_id: string;
            llm_provider: string;
          }[]
        ).map((row) => [row.workspace_id, row.llm_provider])
      );
      const ownReview = new Map(
        (
          db.$sqlite.prepare('SELECT workspace_id, auto_review FROM memory_settings WHERE auto_review IS NOT NULL').all() as {
            workspace_id: string;
            auto_review: AutoReviewMode;
          }[]
        ).map((row) => [row.workspace_id, row.auto_review])
      );
      return {
        nowMs: Date.now(),
        global: {
          enabled: global.enabled,
          llmProvider: own.get('*') ?? null,
          dailyLlmLimit: global.dailyLlmLimit,
          confirmedOnly: global.confirmedOnly,
          autoReview: global.autoReview,
          reviewDailyLimit: global.reviewDailyLimit,
        },
        repos: listMemorySettings(db).map((row) => ({
          workspaceId: row.workspaceId,
          enabled: row.enabled,
          inject: row.inject,
          llmProvider: own.get(row.workspaceId) ?? null,
          dailyLlmLimit: row.dailyLlmLimit,
          autoReview: ownReview.get(row.workspaceId) ?? null,
          reviewDailyLimit: row.reviewDailyLimit,
        })),
        usage: llmUsage(db),
        reviewUsage: reviewUsage(db),
        runs: listExtractRuns(db, { limit: 60 }),
        waiting: memoryCounts(db).review + memoryCounts(db).pairs,
        inject: injectUsage(db, accHome()),
        unassigned: listUnassignedFolders(db),
        doctor: memoryDoctor(db, { accHome: accHome() }),
      };
    },
    fallback
  );
}

/* ------------------------------------------------------------------ Memory loaded into a session */

/** Memories handed to one session (hook at session start, first prompt, `memory_search`, `resume_context`), newest first. */
export function readSessionRecalls(sessionId: string): SessionRecalls {
  return withDb('memory.recalls', (db) => ({ nowMs: Date.now(), rows: listRecentRecalls(db, { sessionId, limit: 100 }) }), { nowMs: Date.now(), rows: [] });
}
