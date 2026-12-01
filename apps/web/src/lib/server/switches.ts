import 'server-only';
import { loadSwitchCatalog, readAllSwitches, readSpeckitState, switchHistory, artifactRows, type ArtifactRow, type SwitchCatalog } from '@acc/cli';
import { speckitDelivery, type SpeckitDelivery } from '@acc/core';
import { readCatalog } from './catalog';
import { readDashboard } from './dashboard';

/* Read side of the rule and skill switches. Resolution is done by @acc/core (through @acc/cli); this only shapes it for pages. */

export interface SwitchRule extends ArtifactRow {
  description: string;
  /** ACC locked, Shared, or the folder of a repo-specific set (rules that ship with `enabled: false`). */
  group: { kind: 'locked' } | { kind: 'shared' } | { kind: 'repo'; name: string } | { kind: 'workspace'; id: string };
  sourcePath: string;
  activation: string;
  globs: string[];
}

export interface SpeckitSkillInfo {
  /** `core` or the extension id. */
  source: string;
  /** Repos that have the skill, with Spec Kit's version there and how each enabled tool receives it. */
  repos: { id: string; version: string | null; tools: { tool: string; how: SpeckitDelivery }[] }[];
}

export interface SwitchSkill extends ArtifactRow {
  description: string;
  sourcePath: string;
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
  speckit: { repos: SpeckitRepoState[]; extensions: string[] };
}

export interface RuleMeta {
  activation: string;
  globs: string[];
}

function groupOf(sourcePath: string, locked: boolean, enabled: boolean, projectWorkspace?: string): SwitchRule['group'] {
  if (projectWorkspace) return { kind: 'workspace', id: projectWorkspace };
  if (locked) return { kind: 'locked' };
  if (enabled) return { kind: 'shared' };
  const parts = sourcePath.split('/');
  // registry/rules/<set>/<file>.md: the folder names the set a repo-specific rule belongs to.
  const folder = parts[0] === 'registry' && parts[1] === 'rules' && parts.length > 3 ? parts[2] : undefined;
  return { kind: 'repo', name: folder ?? 'repo' };
}

export interface SpeckitInput {
  skills: { workspaceId: string; name: string; source: string; version: string | null }[];
  installs: { workspaceId: string; version: string | null; integrations: string[] }[];
  /** Enabled ACC targets, and the content mode that decides whether ACC writes native copies. */
  targets: string[];
  contentMode: string;
}

const NO_SPECKIT: SpeckitInput = { skills: [], installs: [], targets: [], contentMode: 'hybrid' };

export function shapeSwitchData(
  catalog: SwitchCatalog,
  switches: ReturnType<typeof readAllSwitches>,
  meta: { rules: Record<string, RuleMeta>; skills: Record<string, string> },
  speckit: SpeckitInput = NO_SPECKIT
): Omit<SwitchData, 'history'> {
  const rules = artifactRows('rule', catalog, switches).map((row): SwitchRule => {
    const item = catalog.rules.find((rule) => rule.id === row.id);
    const sourcePath = item?.sourcePath ?? '';
    return {
      ...row,
      description: item?.description ?? '',
      sourcePath,
      activation: meta.rules[row.id]?.activation ?? 'always',
      globs: meta.rules[row.id]?.globs ?? [],
      group: groupOf(sourcePath, row.locked, row.defaultOn, row.projectWorkspace),
    };
  });
  const skills = artifactRows('skill', catalog, switches).map((row): SwitchSkill => {
    const item = catalog.skills.find((skill) => skill.id === row.id);
    const info = speckitInfo(row.id, speckit, catalog);
    return {
      ...row,
      workspaces: info ? row.workspaces.filter((w) => info.repos.some((repo) => repo.id === w.id)) : row.workspaces,
      description: item?.description ?? '',
      sourcePath: item?.sourcePath ?? '',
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
  return { workspaces: catalog.workspaces, rules, skills, speckit: { repos, extensions } };
}

function speckitInfo(name: string, speckit: SpeckitInput, catalog: SwitchCatalog): SpeckitSkillInfo | undefined {
  const have = speckit.skills.filter((skill) => skill.name === name && catalog.workspaces.some((workspace) => workspace.id === skill.workspaceId));
  const first = have[0];
  if (!first) return undefined;
  return {
    source: first.source,
    repos: have.map((skill) => {
      const install = speckit.installs.find((item) => item.workspaceId === skill.workspaceId) ?? { integrations: [] };
      return {
        id: skill.workspaceId,
        version: skill.version,
        tools: speckit.targets.map((tool) => ({ tool, how: speckitDelivery(install, tool, speckit.contentMode) })),
      };
    }),
  };
}

export async function readSwitchData(): Promise<SwitchData> {
  const { root, registry, config, targets } = readCatalog();
  const catalog = loadSwitchCatalog(root);
  // Only repos that were synced on this machine can be shown and synced; acc.config.yaml may name more.
  const dash = await readDashboard();
  const known = new Set(dash.repos.map((repo) => repo.id));
  const workspaces = catalog.workspaces.filter((item) => known.has(item.id));
  const base = shapeSwitchData(
    { ...catalog, workspaces },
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
