import {
  applySwitchBatch,
  deleteWorkspaceHome,
  proposeHomeMemories,
  readAllWorkspaceHomes,
  readSwitches,
  readWorkspaceHome,
  readWorkspaceTools,
  refreshMemoryInject,
  setWorkspaceTools,
  syncHomeMemories,
  writeWorkspaceHome,
  type AccDatabase,
  type HomeMatchKind,
  type HomeMemorySyncInput,
  type HomeMemorySyncResult,
  type HomeProposal,
  type HomeProposeInput,
  type WorkspaceHomeRow,
} from '@acc/db';
import type { ArtifactSwitch } from '@acc/core';

/*
 * Database operations of `acc home status|attach|detach|reset|init` (docs/design/home-repo.md §4.2). They join the
 * operations of cli-db.ts: same route through the local server, same direct fallback.
 */

type Args = Record<string, unknown>;

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/** A registered workspace as the home commands need it. */
export interface HomeWorkspace {
  id: string;
  path: string;
  profileId: string | null;
  contentMode: string;
  disabled: boolean;
}

/** What a manifest is compared with: the choices stored for one workspace. */
export interface HomeState {
  workspace: HomeWorkspace | null;
  home: WorkspaceHomeRow | null;
  tools: Record<string, boolean>;
  /** Only the switches of this workspace, not the global ones. */
  switches: ArtifactSwitch[];
}

/** Manifest values to write into acc.db (`acc home reset`). */
export interface HomeResetValues {
  workspaceId: string;
  machineId: string;
  profile?: string;
  tools?: Record<string, boolean>;
  switches?: { kind: 'rule' | 'skill'; id: string; state: 'on' | 'off' }[];
}

function workspaceOf(db: AccDatabase, id: string): HomeWorkspace | null {
  const row = db.$sqlite
    .prepare('SELECT id, path, profile_id AS profileId, content_mode AS contentMode, disabled_at AS disabledAt FROM workspaces WHERE id = ?')
    .get(id) as { id: string; path: string; profileId: string | null; contentMode: string; disabledAt: string | null } | undefined;
  return row ? { id: row.id, path: row.path, profileId: row.profileId, contentMode: row.contentMode, disabled: row.disabledAt !== null } : null;
}

export const CLI_HOME_OPS = {
  /** Import the memory files of a home and forget the memories whose line is gone (docs/design/home-repo.md 6.1). */
  homeMemorySync: (db: AccDatabase, args: Args, home: string): HomeMemorySyncResult => {
    const result = syncHomeMemories(db, args.input as HomeMemorySyncInput);
    if (result.created > 0 || result.removed > 0) refreshMemoryInject(db, home);
    return result;
  },
  /** Lines to publish into the memory files of a home (docs/design/home-repo.md 6.2). Writes nothing. */
  homeMemoryPropose: (db: AccDatabase, args: Args): HomeProposal[] => proposeHomeMemories(db, args.input as HomeProposeInput),
  /** The stored choices of one workspace next to its home match. */
  homeState: (db: AccDatabase, args: Args): HomeState => {
    const workspaceId = text(args.workspaceId);
    return {
      workspace: workspaceOf(db, workspaceId),
      home: readWorkspaceHome(db, workspaceId),
      tools: readWorkspaceTools(db, workspaceId),
      switches: readSwitches(db).filter((item) => item.workspaceId === workspaceId),
    };
  },
  /** Every registered workspace and every recorded home match. */
  homeOverview: (db: AccDatabase): { workspaces: HomeWorkspace[]; homes: WorkspaceHomeRow[] } => ({
    workspaces: (db.$sqlite.prepare('SELECT id FROM workspaces ORDER BY id').all() as { id: string }[])
      .map((row) => workspaceOf(db, row.id))
      .filter((item): item is HomeWorkspace => item !== null),
    homes: readAllWorkspaceHomes(db),
  }),
  /** Pick the home (and manifest) of a workspace by hand. It stays until `acc home detach`. */
  homeAttach: (db: AccDatabase, args: Args): WorkspaceHomeRow => {
    const workspaceId = text(args.workspaceId);
    if (!workspaceOf(db, workspaceId)) throw new Error(`Unknown workspace: ${workspaceId}. Register it first with acc sync <repo>.`);
    writeWorkspaceHome(db, {
      workspaceId,
      homeId: text(args.homeId),
      manifestId: text(args.manifestId),
      matchedBy: 'manual' satisfies HomeMatchKind,
      appliedSha: typeof args.sha === 'string' && args.sha ? args.sha : null,
    });
    return readWorkspaceHome(db, workspaceId) as WorkspaceHomeRow;
  },
  homeDetach: (db: AccDatabase, args: Args): boolean => deleteWorkspaceHome(db, text(args.workspaceId)),
  /** Take the manifest values again: profile, tool choices and switches. Returns what changed. */
  homeReset: (db: AccDatabase, args: Args): string[] => {
    const input = args.values as HomeResetValues;
    const changed: string[] = [];
    if (!workspaceOf(db, input.workspaceId)) throw new Error(`Unknown workspace: ${input.workspaceId}`);
    if (input.profile !== undefined) {
      const result = db.$sqlite
        .prepare('UPDATE workspaces SET profile_id = ? WHERE id = ? AND (profile_id IS NOT ? )')
        .run(input.profile, input.workspaceId, input.profile);
      if (Number(result.changes) > 0) changed.push('profile');
    }
    if (input.tools) for (const id of setWorkspaceTools(db, input.workspaceId, input.tools)) changed.push(`tool ${id}`);
    if (input.switches)
      for (const change of applySwitchBatch(
        db,
        input.switches.map((item) => ({ kind: item.kind, id: item.id, workspaceId: input.workspaceId, state: item.state })),
        { source: 'cli', machineId: input.machineId }
      ))
        changed.push(`${change.kind} ${change.id}`);
    return changed;
  },
};
