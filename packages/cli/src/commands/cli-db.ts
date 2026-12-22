import { existsSync } from 'node:fs';
import path from 'node:path';
import { callServer, configureMcpServer, type McpMode, type ViaServerOptions } from '@acc/mcp';
import type { ArtifactSwitch, ProjectOnlySetting, SpeckitInstall } from '@acc/core';
import {
  applySwitchBatch,
  archiveWorkspace,
  closeDatabase,
  deleteWorkspaceHome,
  driftEvents,
  managedFiles,
  mergeWorkspace,
  openDatabase,
  planWorkspaceMerge,
  gatewayState,
  type GatewayState,
  readProjectOnly,
  readSwitches,
  readWorkspaceHome,
  readWorkspaceTools,
  replaceSpeckitIndex,
  setWorkspaceDisabled,
  setWorkspaceTools,
  syncRuns,
  undeleteWorkspace,
  workspaces,
  writeContentRoots,
  writeHandoffFiles,
  writeMemoryInjectFiles,
  writeWorkspaceHome,
  type AccDatabase,
  type ConflictChoice,
  type HomeMatchKind,
  type MergeCategory,
  type MergeConflictKey,
  type MergePlan,
  type MergeResult,
  type TrashEntry,
  type WorkspaceHomeRow,
} from '@acc/db';
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { accBinPath } from '../accBin.js';
import { CLI_HOME_OPS } from './cli-db-home.js';
import { CLI_VIEW_OPS } from './cli-db-views.js';

/*
 * Ownership of the database work of `acc sync`, `acc status` and the `acc workspace` commands.
 *
 * Decision: the CLI keeps what belongs to this process (files in the repo, the tool installs, prompts). Every database
 * read or write those commands do is one named operation here. With ACC_CLI_MODE=server the operation runs inside the
 * local server, which owns the database; without a server answer it runs in this process, exactly as before. Operations
 * take and return JSON only, so both paths agree, and direct mode uses the same operation code.
 */

export type CliMode = McpMode;

/** `direct` (default): this process opens the database. `server`: ask the local server first. */
export function cliModeOf(env: Record<string, string | undefined> = process.env): CliMode {
  return env.ACC_CLI_MODE === 'server' ? 'server' : 'direct';
}

type Args = Record<string, unknown>;
type Op = (db: AccDatabase, args: Args, home: string) => unknown | Promise<unknown>;

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/** One managed file row as the sync and status commands need it. */
export interface ManagedRow {
  path: string;
  targetId: string;
  scope: string;
  hash: string;
  status: string;
}

export interface WorkspaceRow {
  id: string;
  path: string;
  delivery: 'local' | 'commit';
  disabledAt: string | null;
}

/** Everything `syncRepo` reads from the database before it plans, in one answer. */
export interface SyncSnapshot {
  /** Id of the registered workspace at this folder when the owner turned it off. */
  disabledId: string | null;
  switches: ArtifactSwitch[];
  gateway: GatewayState;
  entries: Record<string, string>;
  projectOnly: ProjectOnlySetting;
  delivery: 'local' | 'commit' | undefined;
  registered: boolean;
  toolChoices: Record<string, boolean>;
  managed: ManagedRow[];
  /** The home manifest recorded for this workspace (workspace_homes), if any. */
  home: WorkspaceHomeRow | null;
}

/** What `syncRepo` records after it wrote the repo files. */
export interface SyncCommit {
  gateway: GatewayState;
  gatewayLine: string;
  entries: Record<string, string>;
  workspaceId: string;
  repo: string;
  delivery: 'local' | 'commit';
  contentMode: string;
  profileId: string | null;
  speckitInstall: SpeckitInstall | null;
  /** Stored tool choices to replace, or null to leave them alone. */
  tools: Record<string, boolean> | null;
  machineId: string;
  rulesVersion: string;
  /**
   * The home manifest this sync applied. 
ull: none applies now, so an automatic match is forgotten (one picked with
   * acc home attach stays). Left out: the stored match is not touched.
   */
  home?: { homeId: string; manifestId: string; matchedBy: HomeMatchKind; sha: string | null } | null;
  /** Profile of the manifest, written only where the workspace has none. */
  profileDefault?: string | null;
  /** Switches of the manifest that the workspace had no choice for. Written as changes made by the CLI. */
  switchDefaults?: { kind: 'rule' | 'skill'; id: string; state: 'on' | 'off' }[];
  planned: { path: string; targetId: string; scope: string; hash: string; actual: string | null; drifted: boolean; status: string; marker?: boolean }[];
  /** Managed rows to drop: removed files and off-target files that were cleaned. */
  dropPaths: string[];
}

export const EMPTY_SNAPSHOT: SyncSnapshot = {
  disabledId: null,
  switches: [],
  entries: {},
  gateway: { mode: 'off', stubs: true, choices: {} },
  projectOnly: { on: false, keep: [] },
  delivery: undefined,
  registered: false,
  toolChoices: {},
  managed: [],
  home: null,
};

function managedOf(db: AccDatabase, workspaceId: string): ManagedRow[] {
  return db.$sqlite
    .prepare('SELECT path, target_id AS targetId, scope, hash, status FROM managed_files WHERE workspace_id = ?')
    .all(workspaceId) as unknown as ManagedRow[];
}

function workspaceRowOf(db: AccDatabase, id: string): WorkspaceRow | null {
  const row = db.$sqlite.prepare('SELECT id, path, delivery, disabled_at AS disabledAt FROM workspaces WHERE id = ?').get(id) as
    { id: string; path: string; delivery: string; disabledAt: string | null } | undefined;
  return row ? { id: row.id, path: row.path, delivery: row.delivery === 'commit' ? 'commit' : 'local', disabledAt: row.disabledAt } : null;
}

/** The hot path reads these files instead of acc.db; rewrite them so a deleted or restored repo is current. */
export function refreshHookFiles(db: AccDatabase, home: string): void {
  for (const write of [() => writeContentRoots(db, home), () => writeHandoffFiles(db, home), () => writeMemoryInjectFiles(db, home)]) {
    try {
      write();
    } catch {
      // Rewritten by the next ingest.
    }
  }
}

export const CLI_DB_OPS = {
  /** Switches, load overrides, project-only mode, delivery, tool choices and managed files of one workspace. */
  syncRead: (db, args): SyncSnapshot => {
    const workspaceId = text(args.workspaceId);
    const repo = path.resolve(text(args.repo));
    const disabled = db.$sqlite.prepare('SELECT id, path FROM workspaces WHERE disabled_at IS NOT NULL').all() as { id: string; path: string }[];
    const row = db.$sqlite.prepare('SELECT delivery,gateway_entries FROM workspaces WHERE id = ?').get(workspaceId) as
      { delivery?: string; gateway_entries?: string } | undefined;
    return {
      disabledId: disabled.find((item) => path.resolve(item.path) === repo)?.id ?? null,
      switches: readSwitches(db),
      gateway: gatewayState(db, workspaceId),
      entries: JSON.parse(row?.gateway_entries ?? '{}') as Record<string, string>,
      projectOnly: readProjectOnly(db, workspaceId),
      delivery: row?.delivery === 'commit' || row?.delivery === 'local' ? row.delivery : undefined,
      registered: row !== undefined,
      toolChoices: readWorkspaceTools(db, workspaceId),
      managed: managedOf(db, workspaceId),
      home: readWorkspaceHome(db, workspaceId),
    };
  },
  /** Register the workspace and record the sync: run row, drift events, managed files. */
  syncCommit: async (db, args, home) => {
    const input = args.commit as SyncCommit;
    const now = new Date().toISOString();
    const runId = randomUUID();
    await db
      .insert(workspaces)
      .values({
        id: input.workspaceId,
        path: input.repo,
        profileId: input.profileId,
        delivery: input.delivery,
        contentMode: input.contentMode,
        updatedAt: now,
      })
      .onConflictDoUpdate({ target: workspaces.id, set: { path: input.repo, contentMode: input.contentMode, updatedAt: now } });
    replaceSpeckitIndex(db, input.workspaceId, input.speckitInstall);
    if (input.tools) setWorkspaceTools(db, input.workspaceId, input.tools);
    db.$sqlite
      .prepare('UPDATE workspaces SET gateway_mode=?,gateway_stubs=?,gateway_line=?,gateway_entries=? WHERE id=?')
      .run(input.gateway.mode, Number(input.gateway.stubs), input.gatewayLine, JSON.stringify(input.entries), input.workspaceId);
    if (input.profileDefault)
      db.$sqlite.prepare('UPDATE workspaces SET profile_id = ? WHERE id = ? AND profile_id IS NULL').run(input.profileDefault, input.workspaceId);
    if (input.switchDefaults && input.switchDefaults.length > 0)
      applySwitchBatch(
        db,
        input.switchDefaults.map((item) => ({ kind: item.kind, id: item.id, workspaceId: input.workspaceId, state: item.state })),
        { source: 'cli', machineId: input.machineId }
      );
    if (input.home)
      writeWorkspaceHome(db, {
        workspaceId: input.workspaceId,
        homeId: input.home.homeId,
        manifestId: input.home.manifestId,
        matchedBy: input.home.matchedBy,
        appliedSha: input.home.sha,
      });
    else if (input.home === null) deleteWorkspaceHome(db, input.workspaceId, { onlyAutomatic: true });
    try {
      writeContentRoots(db, home);
    } catch {
      // Non-fatal: the next ingest rewrites it.
    }
    await db.insert(syncRuns).values({
      id: runId,
      workspaceId: input.workspaceId,
      machineId: input.machineId,
      rulesVersion: input.rulesVersion,
      contentMode: input.contentMode,
      result: 'ok',
      startedAt: now,
      finishedAt: now,
    });
    for (const item of input.planned.filter((entry) => entry.drifted)) {
      await db.insert(driftEvents).values({
        id: randomUUID(),
        workspaceId: input.workspaceId,
        machineId: input.machineId,
        path: item.path,
        expectedHash: item.hash,
        actualHash: item.actual,
        detectedBy: 'detected',
        resolvedAt: null,
      });
      if (item.status === 'managed') {
        await db.insert(driftEvents).values({
          id: randomUUID(),
          workspaceId: input.workspaceId,
          machineId: input.machineId,
          path: item.path,
          expectedHash: item.hash,
          actualHash: item.actual,
          detectedBy: 'restored',
          resolvedAt: now,
        });
      }
    }
    for (const item of input.planned) {
      if (item.marker) {
        // Only a file ACC wrote gets a row. A kept (edited) one keeps the hash of what ACC wrote, so reverting the edit heals it.
        if (item.status === 'kept-modified')
          await db
            .update(managedFiles)
            .set({ status: 'drift' })
            .where(and(eq(managedFiles.workspaceId, input.workspaceId), eq(managedFiles.path, item.path)));
        if (item.status !== 'managed') continue;
      }
      const status = item.status === 'kept-modified' ? 'drift' : item.status;
      await db
        .insert(managedFiles)
        .values({
          workspaceId: input.workspaceId,
          path: item.path,
          targetId: item.targetId,
          syncRunId: runId,
          scope: item.scope,
          hash: item.hash,
          status,
        })
        .onConflictDoUpdate({
          target: [managedFiles.workspaceId, managedFiles.path],
          set: { hash: item.hash, status, syncRunId: runId, targetId: item.targetId },
        });
    }
    for (const dropped of input.dropPaths) {
      await db.delete(managedFiles).where(and(eq(managedFiles.workspaceId, input.workspaceId), eq(managedFiles.path, dropped)));
    }
    writeMemoryInjectFiles(db, home);
    return { runId };
  },
  /** Managed files of one workspace (`acc status`, `acc workspace delete`). */
  managedRows: (db, args): ManagedRow[] => managedOf(db, text(args.workspaceId)),
  workspaceRead: (db, args): WorkspaceRow | null => workspaceRowOf(db, text(args.id)),
  workspaceSetDisabled: (db, args): WorkspaceRow | null => {
    setWorkspaceDisabled(db, text(args.id), args.disabled === true);
    return workspaceRowOf(db, text(args.id));
  },
  /** Move a workspace's data to the trash and rewrite the hook files. */
  workspaceArchive: (db, args, home): TrashEntry => {
    const entry = archiveWorkspace(db, home, text(args.id), new Date(text(args.now) || Date.now()));
    refreshHookFiles(db, home);
    return entry;
  },
  workspaceUndelete: (db, args, home): TrashEntry => {
    const entry = undeleteWorkspace(db, home, text(args.id));
    refreshHookFiles(db, home);
    return entry;
  },
  mergePlan: (db, args): MergePlan => planWorkspaceMerge(db, text(args.from), text(args.to)),
  /** Plan and apply a merge in one connection, so the plan shown is the plan applied. */
  mergeApply: (db, args, home): { plan: MergePlan; result: MergeResult } => {
    const request = args.request as { from: string; to: string; categories?: MergeCategory[]; useSource?: MergeConflictKey[]; disableSource?: boolean };
    const plan = planWorkspaceMerge(db, request.from, request.to);
    const conflicts: Partial<Record<MergeConflictKey, ConflictChoice>> = {};
    for (const key of request.useSource ?? []) conflicts[key] = 'source';
    const result = mergeWorkspace(db, request.from, request.to, {
      ...(request.categories ? { categories: request.categories } : {}),
      conflicts,
      disableSource: request.disableSource !== false,
      accHome: home,
    });
    return { plan, result };
  },
  ...CLI_VIEW_OPS,
  ...CLI_HOME_OPS,
} satisfies Record<string, Op>;

export type CliDbOpName = keyof typeof CLI_DB_OPS;

export const isCliDbOp = (name: unknown): name is CliDbOpName => typeof name === 'string' && Object.hasOwn(CLI_DB_OPS, name);

type OpResult<K extends CliDbOpName> = Awaited<ReturnType<(typeof CLI_DB_OPS)[K]>>;

const BUSY = /database is locked|SQLITE_BUSY/i;

/** Run one operation against `<home>/acc.db` in this process. Retries a locked database a few times, like the MCP ops. */
export async function runCliDbOp(op: CliDbOpName, args: Args, home: string): Promise<unknown> {
  for (let attempt = 0; ; attempt += 1) {
    let db: AccDatabase | null = null;
    try {
      db = openDatabase(path.join(home, 'acc.db'));
      return (await (CLI_DB_OPS[op] as Op)(db, args, home)) ?? null;
    } catch (error) {
      if (attempt >= 5 || !BUSY.test(error instanceof Error ? error.message : String(error))) throw error;
    } finally {
      if (db) closeDatabase(db);
    }
    await new Promise((resolve) => setTimeout(resolve, 100 * (attempt + 1)));
  }
}

/** One operation through the local server (ACC_CLI_MODE=server), else in this process. */
export async function cliDb<K extends CliDbOpName>(
  home: string,
  op: K,
  args: Args = {},
  mode: CliMode = cliModeOf(),
  via: Omit<ViaServerOptions, 'home' | 'mode'> = {}
): Promise<OpResult<K>> {
  if (mode === 'server') {
    // The server is started on demand with this same acc binary.
    configureMcpServer({ accBin: accBinPath() });
    const served = await callServer<{ result: OpResult<K> }>('/api/v1/cli/db-op', { method: 'POST', body: { op, args } }, { home, mode, ...via });
    if (served && 'result' in served) return served.result;
  }
  return (await runCliDbOp(op, args, home)) as OpResult<K>;
}

/** True when there is a database to read. A read never creates `acc.db`. */
export const hasDatabase = (home: string): boolean => existsSync(path.join(home, 'acc.db'));
