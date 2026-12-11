import path from 'node:path';
import { loadConfig, loadRegistry, speckitDelivery, type ArtifactState, type SpeckitDelivery } from '@acc/core';
import {
  artifactRows,
  loadSwitchCatalog,
  readAllSwitches,
  readSpeckitState,
  storedWorkspaces,
  switchHistory,
  type ArtifactRow,
  type SwitchCatalog,
} from './switches.js';
import { listTargets } from './targets.js';
import { resolveAccRoot } from './engine.js';

/*
 * Read side of the rule and skill switches, shaped for pages.
 * Resolution is done by @acc/core; this only trims it so a page does not ship what it can derive:
 * the 3x3 result table is pooled (one per kind of artifact, not one per row), per-repo results are
 * looked up from it, and how a tool receives Spec Kit is stated once per repo instead of once per skill.
 */

export type SwitchChoice = 'on' | 'off' | 'inherit';
export type ResolveTable = Record<SwitchChoice, Record<SwitchChoice, ArtifactState>>;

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
    delivery: Record<string, { tool: string; how: SpeckitDelivery }[]>;
  };
}

/** A page of `SwitchData` with a slice of the skills. Rules, history and the rest are small and always whole. */
export interface SwitchDataPage extends SwitchData {
  skillsTotal: number;
  skillsOffset: number;
}

export interface SpeckitInput {
  skills: { workspaceId: string; name: string; source: string; version: string | null }[];
  installs: { workspaceId: string; version: string | null; integrations: string[] }[];
  /** Enabled ACC targets, and the content mode that decides whether ACC writes native copies. */
  targets: string[];
  contentMode: string;
}

const NO_SPECKIT: SpeckitInput = { skills: [], installs: [], targets: [], contentMode: 'hybrid' };

function groupOf(sourcePath: string, locked: boolean, enabled: boolean, projectWorkspace?: string): SwitchRule['group'] {
  if (projectWorkspace) return { kind: 'workspace', id: projectWorkspace };
  if (locked) return { kind: 'locked' };
  if (enabled) return { kind: 'shared' };
  const parts = sourcePath.split('/');
  // registry/rules/<set>/<file>.md: the folder names the set a repo-specific rule belongs to.
  const folder = parts[0] === 'registry' && parts[1] === 'rules' && parts.length > 3 ? parts[2] : undefined;
  return { kind: 'repo', name: folder ?? 'repo' };
}

/** The result table depends only on these four facts, never on the id. */
export function tableKeyOf(row: Pick<ArtifactRow, 'kind' | 'locked' | 'defaultOn' | 'projectWorkspace'>): string {
  return `${row.kind}:${row.locked ? 'L' : '-'}${row.defaultOn ? 'D' : '-'}${row.projectWorkspace ? 'P' : '-'}`;
}

/** Result of one repo (or `null` for the global view) from a pooled table. */
export function lookupResult(data: Pick<SwitchData, 'tables'>, row: Pick<SwitchRowBase, 'tableKey'>, global: SwitchChoice, repo: SwitchChoice): ArtifactState {
  const table = data.tables[row.tableKey];
  if (!table) throw new Error(`Unknown result table ${row.tableKey}`);
  return table[global][repo];
}

export function shapeSwitchData(
  catalog: SwitchCatalog,
  switches: Parameters<typeof artifactRows>[2],
  meta: { rules: Record<string, { activation: string; globs: string[] }>; skills: Record<string, string> },
  speckit: SpeckitInput = NO_SPECKIT
): Omit<SwitchData, 'history'> {
  const tables: Record<string, ResolveTable> = {};
  const pool = (row: ArtifactRow): string => {
    const key = tableKeyOf(row);
    tables[key] ??= row.table;
    return key;
  };
  const base = (row: ArtifactRow, description: string, sourcePath: string, workspaces: ArtifactRow['workspaces']): SwitchRowBase => ({
    kind: row.kind,
    id: row.id,
    title: row.title,
    locked: row.locked,
    defaultOn: row.defaultOn,
    ...(row.projectWorkspace ? { projectWorkspace: row.projectWorkspace } : {}),
    global: row.global,
    tableKey: pool(row),
    workspaces: workspaces.map((w) => ({ id: w.id, choice: w.choice })),
    description,
    sourcePath,
  });
  const rules = artifactRows('rule', catalog, switches).map((row): SwitchRule => {
    const item = catalog.rules.find((rule) => rule.id === row.id);
    const sourcePath = item?.sourcePath ?? '';
    return {
      ...base(row, item?.description ?? '', sourcePath, row.workspaces),
      activation: meta.rules[row.id]?.activation ?? 'always',
      globs: meta.rules[row.id]?.globs ?? [],
      group: groupOf(sourcePath, row.locked, row.defaultOn, row.projectWorkspace),
    };
  });
  const skills = artifactRows('skill', catalog, switches).map((row): SwitchSkill => {
    const item = catalog.skills.find((skill) => skill.id === row.id);
    const info = speckitInfo(row.id, speckit, catalog);
    const workspaces = info ? row.workspaces.filter((w) => info.repos.some((repo) => repo.id === w.id)) : row.workspaces;
    return {
      ...base(row, item?.description ?? '', item?.sourcePath ?? '', workspaces),
      invocation: meta.skills[row.id] ?? 'auto',
      ...(info ? { speckit: info } : {}),
    };
  });
  const repos: SpeckitRepoState[] = catalog.workspaces.map((workspace) => {
    const install = speckit.installs.find((item) => item.workspaceId === workspace.id);
    return {
      id: workspace.id,
      installed: Boolean(install),
      version: install?.version ?? null,
      integrations: install?.integrations ?? [],
      skills: speckit.skills.filter((skill) => skill.workspaceId === workspace.id).length,
    };
  });
  const extensions = [...new Set(speckit.skills.map((skill) => skill.source).filter((source) => source !== 'core'))].sort();
  const withKit = new Set(speckit.skills.map((skill) => skill.workspaceId));
  const delivery: SwitchData['speckit']['delivery'] = {};
  for (const workspace of catalog.workspaces) {
    if (!withKit.has(workspace.id)) continue;
    const install = speckit.installs.find((item) => item.workspaceId === workspace.id) ?? { integrations: [] };
    delivery[workspace.id] = speckit.targets.map((tool) => ({ tool, how: speckitDelivery(install, tool, speckit.contentMode) }));
  }
  return { workspaces: catalog.workspaces, rules, skills, tables, speckit: { repos, extensions, delivery } };
}

function speckitInfo(name: string, speckit: SpeckitInput, catalog: SwitchCatalog): SpeckitSkillInfo | undefined {
  const have = speckit.skills.filter((skill) => skill.name === name && catalog.workspaces.some((workspace) => workspace.id === skill.workspaceId));
  const first = have[0];
  if (!first) return undefined;
  return { source: first.source, repos: have.map((skill) => ({ id: skill.workspaceId, version: skill.version })) };
}

/** `known`: the workspaces synced on this machine. acc.config.yaml may name more; only these can be shown and synced. */
export function readSwitchDataCore(root: string, known: string[]): SwitchData {
  const registry = loadRegistry(root);
  const config = loadConfig(path.join(root, 'acc.config.yaml'));
  const targets = listTargets(root);
  const catalog = loadSwitchCatalog(root);
  const keep = new Set(known);
  const base = shapeSwitchData(
    { ...catalog, workspaces: catalog.workspaces.filter((item) => keep.has(item.id)) },
    readAllSwitches(),
    {
      rules: Object.fromEntries(registry.rules.map((rule) => [rule.id, { activation: rule.activation, globs: rule.globs ?? [] }])),
      skills: Object.fromEntries(registry.skills.map((skill) => [skill.name, skill.invocation])),
    },
    {
      ...readSpeckitState(),
      targets: targets.filter((target) => target.enabled && target.id !== 'agents-md').map((target) => target.id),
      contentMode: config.defaults.contentMode,
    }
  );
  const history = switchHistory(10).map((row) => ({ id: row.artifactId, kind: row.kind, at: row.at, to: row.toState, workspaceId: row.workspaceId }));
  return { ...base, history };
}

/** What the server serves: workspaces synced on this machine are the stored ones. */
export function readSwitchDataForServer(start: string): SwitchData {
  const root = resolveAccRoot(start);
  return readSwitchDataCore(
    root,
    storedWorkspaces().map((item) => item.id)
  );
}

/** One page of the skills. A limit of 0 or less, or one past the end, still returns the totals. */
export function pageSwitchData(data: SwitchData, offset: number, limit: number): SwitchDataPage {
  const start = Math.max(0, Math.floor(offset));
  const size = Math.max(0, Math.floor(limit));
  return { ...data, skills: data.skills.slice(start, start + size), skillsTotal: data.skills.length, skillsOffset: start };
}
