import path from 'node:path';
import { THRESHOLD_KEYS, type BudgetThresholds, type SpeckitInstall } from '@acc/core';
import {
  archiveSessions,
  deleteSessions,
  descendantsOf,
  getMemoryDetail,
  listHookHealth,
  listMemories,
  listMemorySettings,
  listOpenConflicts,
  memoryCounts,
  readBudgetThresholds,
  readWorkspaceTools,
  replaceSpeckitIndex,
  resetBudgetThresholds,
  setBudgetThreshold,
  unarchiveSessions,
  type AccDatabase,
  type MemoryStatus,
  type MemoryType,
} from '@acc/db';

/*
 * Database operations of the remaining CLI commands: `acc budget thresholds`, `acc hooks status`, `acc speckit status`,
 * `acc tools`, `acc sessions archive|unarchive|delete` and `acc memory list|show|status`. They join the operations of
 * cli-db.ts (same route, same direct fallback). Commands that run an LLM, an embedding model, an ingest or a file
 * import keep their own connection; docs/features/en/cli.md lists them.
 */

type Args = Record<string, unknown>;

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/** A workspace as the commands need it. */
export interface WorkspaceRef {
  id: string;
  path: string;
  delivery: 'local' | 'commit';
}

const toRef = (row: { id: string; path: string; delivery: string }): WorkspaceRef => ({
  id: row.id,
  path: row.path,
  delivery: row.delivery === 'commit' ? 'commit' : 'local',
});

/** What `acc memory status` prints, in one answer. */
export interface MemoryStatusSnapshot {
  counts: ReturnType<typeof memoryCounts>;
  settings: ReturnType<typeof listMemorySettings>;
  openConflicts: number;
}

export const CLI_VIEW_OPS = {
  /** Every registered workspace. */
  workspaceList: (db: AccDatabase): WorkspaceRef[] =>
    (db.$sqlite.prepare('SELECT id, path, delivery FROM workspaces').all() as { id: string; path: string; delivery: string }[]).map(toRef),
  /** A workspace by id, else by the folder it is registered at. */
  workspaceResolve: (db: AccDatabase, args: Args): WorkspaceRef | null => {
    const target = text(args.target);
    const rows = db.$sqlite.prepare('SELECT id, path, delivery FROM workspaces').all() as { id: string; path: string; delivery: string }[];
    const row = rows.find((item) => item.id === target) ?? rows.find((item) => path.resolve(item.path) === path.resolve(target));
    return row ? toRef(row) : null;
  },
  /** Stored tool choices of one workspace. */
  toolChoices: (db: AccDatabase, args: Args): Record<string, boolean> => readWorkspaceTools(db, text(args.workspaceId)),
  /** Reset, set and read the budget limits in one connection. Keys are checked by the caller. */
  budgetThresholds: (db: AccDatabase, args: Args): BudgetThresholds => {
    if (args.reset === true) resetBudgetThresholds(db);
    for (const [key, value] of (Array.isArray(args.set) ? args.set : []) as [string, number][]) {
      if (!(THRESHOLD_KEYS as readonly string[]).includes(key)) throw new Error(`Unknown limit "${key}".`);
      setBudgetThreshold(db, key as keyof BudgetThresholds, Number(value));
    }
    return readBudgetThresholds(db);
  },
  /** Hook health rows plus the last Kiro event per workspace and surface (`acc hooks status`). */
  hookHealth: async (db: AccDatabase) => ({
    health: await listHookHealth(db),
    kiroSeen: (
      db.$sqlite
        .prepare(
          "SELECT workspace_id AS ws, surface, MAX(last_event_at) AS last FROM agent_sessions WHERE target_id = 'kiro' AND workspace_id IS NOT NULL GROUP BY workspace_id, surface"
        )
        .all() as { ws: string; surface: string; last: string | null }[]
    )
      .filter((row) => row.last)
      .map((row): [string, string] => [`${row.ws}|${row.surface}`, row.last as string]),
  }),
  /** Index one repo's Spec Kit skills (`acc speckit status`). */
  speckitIndex: (db: AccDatabase, args: Args): null => {
    replaceSpeckitIndex(db, text(args.workspaceId), (args.install ?? null) as SpeckitInstall | null);
    return null;
  },
  /** `acc sessions archive|unarchive|delete`: resolve the typed ids, change them, return the lines to print. */
  sessionsArchive: (db: AccDatabase, args: Args, home: string): string => {
    const action = text(args.action);
    const typed = (Array.isArray(args.ids) ? args.ids : []).map(String);
    const resolved = typed.map((value) => {
      const rows = db.$sqlite
        .prepare("SELECT id FROM agent_sessions WHERE source = 'acp' AND id LIKE ? ESCAPE '\\' LIMIT 2")
        .all(`${value.replace(/[\\%_]/g, '\\$&')}%`) as { id: string }[];
      const exact = rows.find((row) => row.id === value);
      if (exact) return exact.id;
      if (rows.length === 0) throw new Error(`No Agents-page session starts with "${value}".`);
      if (rows.length > 1) throw new Error(`More than one session starts with "${value}". Type more of the id.`);
      return rows[0]!.id;
    });
    if (action === 'archive') return `archived ${archiveSessions(db, resolved)} of ${resolved.length} sessions`;
    if (action === 'unarchive') return `restored ${unarchiveSessions(db, resolved)} of ${resolved.length} sessions`;
    const withChildren = args.withChildren === true;
    const kids = descendantsOf(db, resolved);
    const result = deleteSessions(db, home, resolved, { withChildren });
    const reason = {
      live: 'it is still running: stop it first',
      worktree: 'its worktree is still active or kept: merge or discard it first',
      unknown: 'it is not an Agents-page session',
    } as const;
    const lines = [`deleted ${result.deleted.length} sessions`];
    if (kids.length > 0 && !withChildren)
      lines.push(`${kids.length} child sessions were kept and are now top-level sessions (use --with-children to delete them too)`);
    for (const item of result.refused) lines.push(`kept ${item.id}: ${reason[item.reason]}`);
    return lines.join('\n');
  },
  /** `acc memory list`. */
  memoryList: (db: AccDatabase, args: Args) =>
    listMemories(db, {
      workspace: typeof args.workspace === 'string' ? args.workspace : undefined,
      scope: args.scope === 'global' || args.scope === 'repo' ? args.scope : undefined,
      type: typeof args.type === 'string' ? (args.type as MemoryType) : undefined,
      status: Array.isArray(args.status) ? (args.status as MemoryStatus[]) : typeof args.status === 'string' ? (args.status as MemoryStatus) : undefined,
      pinned: args.pinned === true ? true : undefined,
      limit: Number(args.limit) || 100,
    }),
  /** `acc memory show`: null when there is no such memory. */
  memoryDetail: (db: AccDatabase, args: Args) => getMemoryDetail(db, text(args.id)) ?? null,
  /** `acc memory status`. */
  memoryStatus: (db: AccDatabase): MemoryStatusSnapshot => ({
    counts: memoryCounts(db),
    settings: listMemorySettings(db),
    openConflicts: listOpenConflicts(db).length,
  }),
};
