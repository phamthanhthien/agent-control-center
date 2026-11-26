import { loadSwitchCatalog, readAllSwitches, switchHistory, artifactRows, type ArtifactRow, type SwitchCatalog } from '@acc/cli';
import { readCatalog } from '@/lib/catalog';
import { readDashboard } from '@/lib/dashboard';

/* Read side of the rule and skill switches. Resolution is done by @acc/core (through @acc/cli); this only shapes it for pages. */

export interface SwitchRule extends ArtifactRow {
  description: string;
  /** ACC locked, Shared, or the folder of a repo-specific set (rules that ship with `enabled: false`). */
  group: { kind: 'locked' } | { kind: 'shared' } | { kind: 'repo'; name: string };
  sourcePath: string;
  activation: string;
  globs: string[];
}

export interface SwitchSkill extends ArtifactRow {
  description: string;
  sourcePath: string;
  invocation: string;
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
}

export interface RuleMeta {
  activation: string;
  globs: string[];
}

function groupOf(sourcePath: string, locked: boolean, enabled: boolean): SwitchRule['group'] {
  if (locked) return { kind: 'locked' };
  if (enabled) return { kind: 'shared' };
  const parts = sourcePath.split('/');
  // registry/rules/<set>/<file>.md: the folder names the set a repo-specific rule belongs to.
  const folder = parts[0] === 'registry' && parts[1] === 'rules' && parts.length > 3 ? parts[2] : undefined;
  return { kind: 'repo', name: folder ?? 'repo' };
}

export function shapeSwitchData(
  catalog: SwitchCatalog,
  switches: ReturnType<typeof readAllSwitches>,
  meta: { rules: Record<string, RuleMeta>; skills: Record<string, string> }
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
      group: groupOf(sourcePath, row.locked, row.defaultOn),
    };
  });
  const skills = artifactRows('skill', catalog, switches).map((row): SwitchSkill => {
    const item = catalog.skills.find((skill) => skill.id === row.id);
    return { ...row, description: item?.description ?? '', sourcePath: item?.sourcePath ?? '', invocation: meta.skills[row.id] ?? 'auto' };
  });
  return { workspaces: catalog.workspaces, rules, skills };
}

export async function readSwitchData(): Promise<SwitchData> {
  const { root, registry } = readCatalog();
  const catalog = loadSwitchCatalog(root);
  // Only repos that were synced on this machine can be shown and synced; acc.config.yaml may name more.
  const dash = await readDashboard();
  const known = new Set(dash.repos.map((repo) => repo.id));
  const workspaces = catalog.workspaces.filter((item) => known.has(item.id));
  const base = shapeSwitchData({ ...catalog, workspaces }, readAllSwitches(), {
    rules: Object.fromEntries(registry.rules.map((rule) => [rule.id, { activation: rule.activation, globs: rule.globs ?? [] }])),
    skills: Object.fromEntries(registry.skills.map((skill) => [skill.name, skill.invocation])),
  });
  const history = switchHistory(10).map((row) => ({ id: row.artifactId, kind: row.kind, at: row.at, to: row.toState, workspaceId: row.workspaceId }));
  return { ...base, history };
}
