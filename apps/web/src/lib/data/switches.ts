import path from 'node:path';
import { loadSwitchCatalog, readAllSwitches, switchHistory, artifactRows, type ArtifactRow, type SwitchCatalog } from '@acc/cli';
import { readCatalog } from '@/lib/catalog';
import { readDashboard } from '@/lib/dashboard';

/* Read side of the rule and skill switches. All resolution is done by @acc/core through @acc/cli; this only shapes it for pages. */

export type Choice = 'on' | 'off' | 'inherit';

export interface SwitchRule extends ArtifactRow {
  description: string;
  /** ACC locked, Shared, or the folder of a repo-specific set (rules that ship with `enabled: false`). */
  group: { kind: 'locked' } | { kind: 'shared' } | { kind: 'repo'; name: string };
  sourcePath: string;
  activation: string;
}

export interface SwitchSkill extends ArtifactRow {
  description: string;
  group: { kind: 'shared' } | { kind: 'repo'; name: string };
  sourcePath: string;
}

export interface SwitchData {
  workspaces: { id: string; path: string | null }[];
  rules: SwitchRule[];
  skills: SwitchSkill[];
  /** Number of stored rows that are overrides (repo or global). */
  overrides: number;
  history: { text: string; at: string }[];
}

function groupOf(sourcePath: string, locked: boolean, enabled: boolean): SwitchRule['group'] {
  if (locked) return { kind: 'locked' };
  if (enabled) return { kind: 'shared' };
  const parts = sourcePath.split('/');
  const folder = parts[0] === 'registry' && parts.length > 3 ? parts[2] : 'repo';
  return { kind: 'repo', name: folder ?? 'repo' };
}

export function shapeSwitchData(
  catalog: SwitchCatalog,
  switches: ReturnType<typeof readAllSwitches>,
  activations: Record<string, string>
): Omit<SwitchData, 'history'> {
  const rules = artifactRows('rule', catalog, switches).map((row) => {
    const item = catalog.rules.find((rule) => rule.id === row.id);
    const sourcePath = item?.sourcePath ?? '';
    return {
      ...row,
      description: item?.description ?? '',
      sourcePath,
      activation: activations[row.id] ?? 'always',
      group: groupOf(sourcePath, row.locked, row.defaultOn),
    } satisfies SwitchRule;
  });
  const skills = artifactRows('skill', catalog, switches).map((row) => {
    const item = catalog.skills.find((skill) => skill.id === row.id);
    return {
      ...row,
      description: item?.description ?? '',
      sourcePath: item?.sourcePath ?? '',
      group: row.defaultOn ? ({ kind: 'shared' } as const) : ({ kind: 'repo', name: 'repo' } as const),
    } satisfies SwitchSkill;
  });
  return { workspaces: catalog.workspaces, rules, skills, overrides: switches.length };
}

export async function readSwitchData(): Promise<SwitchData> {
  const { root, registry } = readCatalog();
  const catalog = loadSwitchCatalog(root);
  // Only workspaces that exist on this machine can be synced; the catalog also lists names from acc.config.yaml.
  const dash = await readDashboard();
  const known = new Set(dash.repos.map((repo) => repo.id));
  const workspaces = catalog.workspaces.filter((item) => known.has(item.id) || item.path !== null);
  const base = shapeSwitchData({ ...catalog, workspaces }, readAllSwitches(), Object.fromEntries(registry.rules.map((rule) => [rule.id, rule.activation])));
  const history = switchHistory(10).map((row) => ({
    at: row.at,
    text: `${row.artifactId} ${row.toState === 'inherit' ? 'reset to inherit' : `turned ${row.toState}`}${row.workspaceId ? ` in ${row.workspaceId}` : ' globally'}`,
  }));
  return { ...base, history };
}

export function relativeRegistryPath(root: string, file: string): string {
  return path.relative(root, file).split(path.sep).join('/');
}
