import { existsSync } from 'node:fs';
import path from 'node:path';
import {
  lintSwitches,
  loadConfig,
  loadRegistryWithHomes,
  resolveArtifactState,
  ruleSubject,
  type ArtifactKind,
  type ArtifactState,
  type ArtifactSwitch,
  type LintIssue,
} from '@acc/core';
import {
  applySwitchBatch,
  closeDatabase,
  listPromotedDrafts,
  listSwitchChanges,
  openDatabase,
  readSpeckitIndex,
  readSpeckitInstalls,
  readSwitches,
  setPromotionDraftOn,
  type AccDatabase,
  type SwitchChange,
  type IndexedSpeckitInstall,
  type IndexedSpeckitSkill,
  type SwitchChangeRow,
} from '@acc/db';
import { accHome, detectMachine, doctor, loadBootstrap, readMachine, resolveAccRoot, syncRepo } from './engine.js';
import { assertManagedRoot } from './guard.js';

export type { SwitchChange, SwitchChangeRow };

export interface CatalogRule {
  id: string;
  title: string;
  locked: boolean;
  enabled: boolean;
  tags: string[];
  sourcePath: string;
  description?: string;
  /** Set for a project rule: the only workspace it applies to. */
  workspaceId?: string;
}

export interface CatalogSkill {
  id: string;
  description: string;
  enabled: boolean;
  tags: string[];
  sourcePath: string;
  /** Spec Kit skills are indexed per repo and owned by Spec Kit. The switch hides ACC's copy and the MCP entry, nothing else. */
  speckit?: { workspaces: string[] };
}

export interface SwitchCatalog {
  rules: CatalogRule[];
  skills: CatalogSkill[];
  /** Workspaces named in acc.config.yaml or already synced on this machine. */
  workspaces: { id: string; path: string | null }[];
}

function databaseFile(): string {
  return path.join(accHome(), 'acc.db');
}

function withDatabase<T>(work: (db: AccDatabase) => T): T {
  const db = openDatabase(databaseFile());
  try {
    return work(db);
  } finally {
    closeDatabase(db);
  }
}

export function storedWorkspaces(): { id: string; path: string; profileId: string | null }[] {
  if (!existsSync(databaseFile())) return [];
  return withDatabase(
    (db) =>
      db.$sqlite.prepare('SELECT id, path, profile_id AS profileId FROM workspaces ORDER BY id').all() as unknown as {
        id: string;
        path: string;
        profileId: string | null;
      }[]
  );
}

/** Spec Kit skills found in any synced repo, one entry per name. */
function speckitCatalogSkills(): CatalogSkill[] {
  if (!existsSync(databaseFile())) return [];
  const byName = new Map<string, CatalogSkill>();
  for (const skill of withDatabase((db) => readSpeckitIndex(db))) {
    const entry = byName.get(skill.name) ?? {
      id: skill.name,
      description: skill.description,
      enabled: true,
      tags: ['speckit', skill.source],
      sourcePath: skill.sourcePath,
      speckit: { workspaces: [] },
    };
    entry.speckit?.workspaces.push(skill.workspaceId);
    byName.set(skill.name, entry);
  }
  return [...byName.values()];
}

export function loadSwitchCatalog(start: string): SwitchCatalog {
  const root = resolveAccRoot(start);
  const config = loadConfig(path.join(root, 'acc.config.yaml'));
  const registry = loadRegistryWithHomes(root);
  const bootstrap = loadBootstrap(root);
  const rules = [...(bootstrap ? [bootstrap] : []), ...registry.rules.filter((rule) => rule.id !== bootstrap?.id)];
  const stored = storedWorkspaces();
  const ids = new Set<string>([...config.workspaces.map((item) => item.id), ...stored.map((item) => item.id)]);
  return {
    rules: rules.map((rule) => ({
      id: rule.id,
      title: rule.title,
      locked: rule.locked,
      enabled: rule.enabled,
      tags: rule.tags,
      sourcePath: rule.sourcePath,
      ...(rule.description ? { description: rule.description } : {}),
      ...(rule.workspaceId ? { workspaceId: rule.workspaceId } : {}),
    })),
    skills: [
      ...registry.skills.map((skill) => ({
        id: skill.name,
        description: skill.description,
        enabled: skill.enabled,
        tags: skill.tags,
        sourcePath: skill.sourcePath,
      })),
      ...speckitCatalogSkills(),
    ],
    workspaces: [...ids].sort().map((id) => ({ id, path: stored.find((item) => item.id === id)?.path ?? null })),
  };
}

export function readAllSwitches(): ArtifactSwitch[] {
  if (!existsSync(databaseFile())) return [];
  return withDatabase((db) => readSwitches(db));
}

/** The Spec Kit index kept by `acc sync` and `acc speckit status`. Empty before the first sync. */
export function readSpeckitState(): { skills: IndexedSpeckitSkill[]; installs: IndexedSpeckitInstall[] } {
  if (!existsSync(databaseFile())) return { skills: [], installs: [] };
  return withDatabase((db) => ({ skills: readSpeckitIndex(db), installs: readSpeckitInstalls(db) }));
}

export function switchHistory(limit = 50): SwitchChangeRow[] {
  if (!existsSync(databaseFile())) return [];
  return withDatabase((db) => listSwitchChanges(db, { limit }));
}

function subjectOf(catalog: SwitchCatalog, kind: ArtifactKind, id: string) {
  if (kind === 'rule') {
    const rule = catalog.rules.find((item) => item.id === id);
    return rule ? ruleSubject({ id, enabled: rule.enabled, locked: rule.locked, workspaceId: rule.workspaceId }) : undefined;
  }
  const skill = catalog.skills.find((item) => item.id === id);
  return skill ? { kind, id, enabled: skill.enabled, locked: false } : undefined;
}

export function stateOf(
  catalog: SwitchCatalog,
  kind: ArtifactKind,
  id: string,
  workspaceId: string | null,
  switches: ArtifactSwitch[]
): ArtifactState | undefined {
  const subject = subjectOf(catalog, kind, id);
  return subject ? resolveArtifactState(subject, workspaceId, switches) : undefined;
}

/**
 * Memories promoted to a draft: archive the memory once its draft is on (globally or in any known workspace), restore it
 * when the draft is off again. Enabling a draft is a frontmatter flag or a switch row, with no code path of its own,
 * so this runs after a switch change and after `acc sync` and acts only when the state changed since the last run.
 */
export function reconcilePromotedDrafts(start: string = process.cwd()): { archived: string[]; restored: string[] } {
  const out = { archived: [] as string[], restored: [] as string[] };
  if (!existsSync(databaseFile())) return out;
  const catalog = loadSwitchCatalog(start);
  return withDatabase((db) => {
    const switches = readSwitches(db);
    for (const draft of listPromotedDrafts(db)) {
      const states = [null, ...catalog.workspaces.map((item) => item.id)].map((workspaceId) =>
        stateOf(catalog, draft.kind, draft.artifactId, workspaceId, switches)
      );
      // A draft that was deleted from the registry is not on.
      const on = states.some((state) => state?.on === true);
      const result = setPromotionDraftOn(db, draft.memoryId, on);
      if (result === 'archived') out.archived.push(draft.memoryId);
      if (result === 'restored') out.restored.push(draft.memoryId);
    }
    return out;
  });
}

/** Why a batch cannot be applied. Empty means every change is valid. Nothing is written here. */
export function validateSwitchChanges(catalog: SwitchCatalog, changes: readonly SwitchChange[], stored: readonly ArtifactSwitch[] = []): string[] {
  const errors: string[] = [];
  for (const change of changes) {
    const label = `${change.kind} ${change.id}`;
    if (change.kind !== 'rule' && change.kind !== 'skill') {
      errors.push(`Unknown kind ${String(change.kind)}`);
      continue;
    }
    if (change.state !== 'on' && change.state !== 'off' && change.state !== 'inherit') {
      errors.push(`${label}: state must be on, off or inherit`);
      continue;
    }
    const subject = subjectOf(catalog, change.kind, change.id);
    const hasRow = stored.some((item) => item.kind === change.kind && item.artifactId === change.id && item.workspaceId === change.workspaceId);
    if (!subject) {
      // An orphaned switch can still be removed, which is what the lint message tells the user to do.
      if (!(change.state === 'inherit' && hasRow)) errors.push(`Unknown ${change.kind} ${change.id}`);
    } else if (subject.kind === 'rule' && subject.projectWorkspace && change.state !== 'inherit' && change.workspaceId !== subject.projectWorkspace) {
      errors.push(`${label} is a project rule of ${subject.projectWorkspace}. Use --workspace ${subject.projectWorkspace}.`);
    } else if (subject.locked && change.state !== 'inherit') {
      errors.push(`${label} is locked and always on. It cannot be switched ${change.state}.`);
    }
    if (change.workspaceId !== null) {
      const known = catalog.workspaces.some((item) => item.id === change.workspaceId);
      if (!known && !(change.state === 'inherit' && hasRow)) errors.push(`Unknown workspace ${change.workspaceId}`);
    }
  }
  return errors;
}

export interface ApplyOptions {
  source: 'cli' | 'api';
  /** Start folder used to find the registry. */
  start?: string;
  /** Set false to only write (the CLI does this; `acc sync` applies it). */
  sync?: boolean;
}

export interface WorkspaceSync {
  workspaceId: string;
  ok: boolean;
  message: string;
}

export interface ApplyResult {
  /** Changes that altered a stored state. */
  applied: SwitchChange[];
  syncs: WorkspaceSync[];
}

export class SwitchValidationError extends Error {
  constructor(readonly errors: string[]) {
    super(errors.join(' '));
    this.name = 'SwitchValidationError';
  }
}

/**
 * Validate everything, write all rows and history in one transaction, then sync the affected workspaces.
 * A rejected batch writes nothing and syncs nothing.
 */
export async function applySwitchChanges(changes: readonly SwitchChange[], options: ApplyOptions): Promise<ApplyResult> {
  const start = options.start ?? process.cwd();
  const catalog = loadSwitchCatalog(start);
  const errors = validateSwitchChanges(catalog, changes, readAllSwitches());
  if (errors.length > 0) throw new SwitchValidationError(errors);
  const machineId = (readMachine() ?? detectMachine(resolveAccRoot(start))).machineId;
  const applied = withDatabase((db) => applySwitchBatch(db, changes, { source: options.source, machineId }));
  if (applied.length > 0) reconcilePromotedDrafts(start);
  const syncs: WorkspaceSync[] = [];
  if (options.sync === false || applied.length === 0) return { applied, syncs };
  const everything = applied.some((change) => change.workspaceId === null);
  const targets = everything ? storedWorkspaces() : storedWorkspaces().filter((item) => applied.some((change) => change.workspaceId === item.id));
  for (const workspace of targets) {
    // A workspace folder that is gone is not a failure, and its rows stay in acc.db.
    if (!existsSync(workspace.path)) {
      syncs.push({ workspaceId: workspace.id, ok: true, message: `${workspace.id}: skipped (path missing)` });
      continue;
    }
    try {
      const result = await syncRepo(assertManagedRoot(workspace.path));
      syncs.push({ workspaceId: workspace.id, ok: true, message: `Synced ${workspace.id}: ${result.files.length} files.` });
    } catch (error) {
      syncs.push({ workspaceId: workspace.id, ok: false, message: error instanceof Error ? error.message : 'Sync failed' });
    }
  }
  return { applied, syncs };
}

export interface ArtifactRow {
  kind: ArtifactKind;
  id: string;
  title: string;
  locked: boolean;
  /** The artifact default (`enabled` frontmatter). */
  defaultOn: boolean;
  /** Set for a project rule: the only workspace it can be on in. Its global choice is always inherit. */
  projectWorkspace?: string;
  /** Global choice, or inherit. */
  global: 'on' | 'off' | 'inherit';
  /** Result with no repo (global view). */
  state: ArtifactState;
  workspaces: { id: string; choice: 'on' | 'off' | 'inherit'; state: ArtifactState }[];
  /**
   * What the resolver returns for every combination of global choice and repo choice, indexed `table[global][repo]`.
   * It does not depend on the repo, so a UI can preview a staged change by looking it up instead of re-implementing the rules.
   */
  table: Record<'inherit' | 'on' | 'off', Record<'inherit' | 'on' | 'off', ArtifactState>>;
}

type Pick3 = 'inherit' | 'on' | 'off';

function resolutionTable(subject: { kind: ArtifactKind; id: string; enabled?: boolean; locked?: boolean; projectWorkspace?: string }): ArtifactRow['table'] {
  // A project rule is only ever on in its own workspace, so the table must be computed there.
  const probe = (subject as { projectWorkspace?: string }).projectWorkspace ?? '\0repo';
  const entry = (global: Pick3, repo: Pick3): ArtifactState => {
    const switches: ArtifactSwitch[] = [];
    if (global !== 'inherit') switches.push({ kind: subject.kind, artifactId: subject.id, workspaceId: null, state: global });
    if (repo !== 'inherit') switches.push({ kind: subject.kind, artifactId: subject.id, workspaceId: probe, state: repo });
    return resolveArtifactState(subject, probe, switches);
  };
  const row = (global: Pick3) => ({ inherit: entry(global, 'inherit'), on: entry(global, 'on'), off: entry(global, 'off') });
  return { inherit: row('inherit'), on: row('on'), off: row('off') };
}

/** Rules or skills with default, global choice, per-repo choice, result and `decidedBy`. */
export function artifactRows(kind: ArtifactKind, catalog: SwitchCatalog, switches: ArtifactSwitch[]): ArtifactRow[] {
  const items =
    kind === 'rule' ? catalog.rules.map((rule) => ({ id: rule.id, title: rule.title })) : catalog.skills.map((skill) => ({ id: skill.id, title: skill.id }));
  const choiceOf = (id: string, workspaceId: string | null) =>
    switches.find((item) => item.kind === kind && item.artifactId === id && item.workspaceId === workspaceId)?.state ?? 'inherit';
  return items.map((item) => {
    const subject = subjectOf(catalog, kind, item.id);
    if (!subject) throw new Error(`Unknown ${kind} ${item.id}`);
    return {
      kind,
      id: item.id,
      title: item.title,
      locked: subject.locked === true,
      defaultOn: subject.enabled !== false,
      global: choiceOf(item.id, null),
      state: resolveArtifactState(subject, null, switches),
      table: resolutionTable(subject),
      ...(subject.projectWorkspace ? { projectWorkspace: subject.projectWorkspace } : {}),
      workspaces: catalog.workspaces
        .filter((workspace) => !subject.projectWorkspace || workspace.id === subject.projectWorkspace)
        .map((workspace) => ({
          id: workspace.id,
          choice: choiceOf(item.id, workspace.id),
          state: resolveArtifactState(subject, workspace.id, switches),
        })),
    };
  });
}

/** Lint for stored switches: locked rules turned off, unknown ids and workspaces (orphans). */
export function lintStoredSwitches(start: string): LintIssue[] {
  if (!existsSync(databaseFile())) return [];
  const catalog = loadSwitchCatalog(start);
  return lintSwitches(readAllSwitches(), {
    rules: catalog.rules.map((rule) => ({ id: rule.id, locked: rule.locked, ...(rule.workspaceId ? { projectWorkspace: rule.workspaceId } : {}) })),
    skills: catalog.skills.map((skill) => ({ id: skill.id })),
    workspaceIds: catalog.workspaces.map((item) => item.id),
  });
}

export function formatArtifactList(kind: ArtifactKind, catalog: SwitchCatalog, switches: ArtifactSwitch[], workspaceId: string | null): string {
  const owner = (id: string): string | undefined => (kind === 'rule' ? catalog.rules.find((rule) => rule.id === id)?.workspaceId : undefined);
  const speckitOf = (id: string) => (kind === 'skill' ? catalog.skills.find((skill) => skill.id === id)?.speckit : undefined);
  // A repo list shows the shared rules and that repo's own project rules, nothing else.
  const rows = artifactRows(kind, catalog, switches).filter((row) => {
    const project = owner(row.id);
    if (workspaceId !== null && project && project !== workspaceId) return false;
    const speckit = speckitOf(row.id);
    return !(workspaceId !== null && speckit && !speckit.workspaces.includes(workspaceId));
  });
  if (rows.length === 0) return `no ${kind}s`;
  return rows
    .map((row) => {
      const state = workspaceId === null ? row.state : (row.workspaces.find((item) => item.id === workspaceId)?.state ?? row.state);
      const project = owner(row.id);
      const note = project ? ` [project rule: ${project}]` : speckitOf(row.id) ? ' [Spec Kit]' : '';
      return `${state.on ? 'on ' : 'off'} ${row.id} decidedBy: ${state.decidedBy}${note}`;
    })
    .join('\n');
}

/** `acc doctor` output plus a check of stored switches (orphans are reported with the command that removes them). */
export function doctorReport(start: string): string[] {
  const lines = doctor(start);
  try {
    const issues = lintStoredSwitches(start);
    if (issues.length === 0) lines.push('ok switches');
    for (const issue of issues) lines.push(`warn ${issue.message}`);
  } catch (error) {
    lines.push(`warn switches could not be checked: ${error instanceof Error ? error.message : String(error)}`);
  }
  return lines;
}
