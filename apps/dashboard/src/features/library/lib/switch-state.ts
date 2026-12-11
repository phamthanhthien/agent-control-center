import type { ResolveTable, SwitchChangeInput, SwitchChoice, SwitchData, SwitchRule, SwitchSkill } from '@acc/server-client/browser';

/*
 * Staged rule and skill switches. A change is kept here until the person applies the whole batch, like apps/web:
 * the server validates all of it, writes it in one transaction and syncs the workspaces it touched.
 * Resolution (locked, then repo, then global, then default) is done by the server and shipped as pooled tables.
 */

export type SwitchRow = SwitchRule | SwitchSkill;
export type SwitchResult = ResolveTable[SwitchChoice][SwitchChoice];
export type StagedSwitches = ReadonlyMap<string, SwitchChangeInput>;

export const SWITCH_CHOICES: readonly SwitchChoice[] = ['on', 'off', 'inherit'];

/** Key of one switch: the artifact and the workspace (`*` is the global one). */
export function switchKey(kind: SwitchChangeInput['kind'], id: string, workspaceId: string | null): string {
  return `${kind}:${id}:${workspaceId ?? '*'}`;
}

/** The stored choice of a row for a workspace (or globally when `workspaceId` is null), ignoring anything staged. */
export function storedChoice(row: SwitchRow, workspaceId: string | null): SwitchChoice {
  if (workspaceId === null) return row.global;
  return row.workspaces.find((item) => item.id === workspaceId)?.choice ?? 'inherit';
}

/** The choice shown: the staged one when there is one, else the stored one. */
export function choiceOf(row: SwitchRow, workspaceId: string | null, staged: StagedSwitches): SwitchChoice {
  return staged.get(switchKey(row.kind, row.id, workspaceId))?.state ?? storedChoice(row, workspaceId);
}

/** Result of the row for one workspace (or the global view) with the staged choices applied. */
export function resultOf(data: Pick<SwitchData, 'tables'>, row: SwitchRow, workspaceId: string | null, staged: StagedSwitches): SwitchResult | null {
  const table = data.tables[row.tableKey];
  if (!table) return null;
  const global = choiceOf(row, null, staged);
  const own = workspaceId === null ? 'inherit' : choiceOf(row, workspaceId, staged);
  return table[global][own];
}

/** Stage one change, or drop it when it puts the choice back to what is stored. Returns a new map. */
export function stageChange(staged: StagedSwitches, row: SwitchRow, workspaceId: string | null, state: SwitchChoice): Map<string, SwitchChangeInput> {
  const next = new Map(staged);
  const key = switchKey(row.kind, row.id, workspaceId);
  if (state === storedChoice(row, workspaceId)) next.delete(key);
  else next.set(key, { kind: row.kind, id: row.id, workspaceId, state });
  return next;
}

/** Workspaces that receive the row (result on), with the staged choices applied. Project rules count their one workspace. */
export function receivingWorkspaces(data: Pick<SwitchData, 'tables' | 'workspaces'>, row: SwitchRow, staged: StagedSwitches): string[] {
  const candidates = row.projectWorkspace ? [row.projectWorkspace] : row.workspaces.map((item) => item.id);
  return candidates.filter((id) => resultOf(data, row, id, staged)?.on === true);
}

export interface RuleGroup {
  key: string;
  kind: SwitchRule['group']['kind'];
  name: string | null;
  rules: SwitchRule[];
}

const GROUP_ORDER: Record<SwitchRule['group']['kind'], number> = { locked: 0, shared: 1, repo: 2, workspace: 3 };

/** Rules in the order apps/web shows them: locked, shared, then one group per repo-specific set or project. */
export function groupRules(rules: readonly SwitchRule[]): RuleGroup[] {
  const groups = new Map<string, RuleGroup>();
  for (const rule of rules) {
    const name = rule.group.kind === 'repo' ? rule.group.name : rule.group.kind === 'workspace' ? rule.group.id : null;
    const key = `${rule.group.kind}:${name ?? ''}`;
    const group = groups.get(key) ?? { key, kind: rule.group.kind, name, rules: [] };
    group.rules.push(rule);
    groups.set(key, group);
  }
  return [...groups.values()]
    .map((group) => ({ ...group, rules: [...group.rules].sort((a, b) => a.title.localeCompare(b.title)) }))
    .sort((a, b) => GROUP_ORDER[a.kind] - GROUP_ORDER[b.kind] || (a.name ?? '').localeCompare(b.name ?? ''));
}
