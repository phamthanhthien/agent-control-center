'use client';

import type { ArtifactState } from '@acc/core';
import { StatusBadge } from './status-badge';
import { StatusSwitch } from './status-switch';
import { Icon } from './icon';
import { useV } from '@/lib/i18n/use-i18n';
import { useStaging, type Choice, type SwitchKind } from './staging';
import type { SpeckitDelivery } from '@acc/core';
import type { SwitchData, SwitchRowBase } from '@/lib/server/switches';

/* Shared pieces of the Library and Workspace switch UIs. Resolution itself is done on the server by @acc/core;
   the data layer ships a 3x3 table (global choice x repo choice -> result) per artifact and this code only looks it up. */

export type ResolveTable = Record<Choice, Record<Choice, ArtifactState>>;

export interface SwitchWorkspace {
  id: string;
  choice: Choice;
}

export interface SwitchItem {
  kind: SwitchKind;
  id: string;
  title: string;
  description: string;
  locked: boolean;
  defaultOn: boolean;
  global: Choice;
  table: ResolveTable;
  workspaces: SwitchWorkspace[];
  sourcePath: string;
  /** Project rule: the only repo it can be on in. */
  projectWorkspace?: string;
  /** Spec Kit skill: source and the repos that have it. */
  speckit?: SwitchSpeckit;
}

/** Spec Kit skill as the UI uses it: source and repos, each with how every tool receives it there. */
export interface SwitchSpeckit {
  source: string;
  repos: { id: string; version: string | null; tools: { tool: string; how: SpeckitDelivery }[] }[];
}

/** The shared fields of a row in SwitchData, with the pooled result table and the per-repo delivery put back. */
export function switchItemOf(
  data: Pick<SwitchData, 'tables' | 'speckit'>,
  entry: SwitchRowBase & { speckit?: { source: string; repos: { id: string; version: string | null }[] } }
): SwitchItem {
  const table = data.tables[entry.tableKey];
  if (!table) throw new Error(`Unknown result table ${entry.tableKey}`);
  return {
    kind: entry.kind,
    id: entry.id,
    title: entry.title,
    description: entry.description,
    locked: entry.locked,
    defaultOn: entry.defaultOn,
    global: entry.global,
    table,
    workspaces: entry.workspaces.map((w) => ({ id: w.id, choice: w.choice })),
    sourcePath: entry.sourcePath,
    ...(entry.projectWorkspace ? { projectWorkspace: entry.projectWorkspace } : {}),
    ...(entry.speckit
      ? { speckit: { source: entry.speckit.source, repos: entry.speckit.repos.map((repo) => ({ ...repo, tools: data.speckit.delivery[repo.id] ?? [] })) } }
      : {}),
  };
}

/** Stored choice, replaced by the staged one when there is one. */
export function useChoice(item: Pick<SwitchItem, 'kind' | 'id' | 'global' | 'workspaces'>, workspaceId: string | null): Choice {
  const { choice } = useStaging();
  const staged = choice(item.kind, item.id, workspaceId);
  if (staged) return staged;
  return workspaceId === null ? item.global : (item.workspaces.find((w) => w.id === workspaceId)?.choice ?? 'inherit');
}

export function storedChoice(item: Pick<SwitchItem, 'global' | 'workspaces'>, workspaceId: string | null): Choice {
  return workspaceId === null ? item.global : (item.workspaces.find((w) => w.id === workspaceId)?.choice ?? 'inherit');
}

/** Result for one repo (or `null` for the global view) given the current stored and staged choices. */
export function useResult(item: SwitchItem, workspaceId: string | null): ArtifactState {
  const global = useChoice(item, null);
  const own = useChoice(item, workspaceId);
  return item.table[global][workspaceId === null ? 'inherit' : own];
}

export function ResultChip({ on }: { on: boolean }) {
  const v = useV();
  return <StatusBadge kind={on ? 'synced' : 'disabled'}>{on ? v('sw_on') : v('sw_off')}</StatusBadge>;
}

export function DecidedBy({ by, kind }: { by: ArtifactState['decidedBy']; kind: SwitchKind }) {
  const v = useV();
  return (
    <>
      {by === 'locked'
        ? v('sw_by_locked')
        : by === 'scope'
          ? v('sw_by_scope')
          : by === 'workspace'
            ? v('sw_by_workspace')
            : by === 'global'
              ? v('sw_by_global')
              : kind === 'rule'
                ? v('sw_by_default')
                : v('sw_by_default_skill')}
    </>
  );
}

export function LockIcon() {
  const v = useV();
  return (
    <span title={v('sw_locked_hint')} className="inline-flex text-muted-foreground">
      <Icon n="lock" />
      <span className="sr-only">{v('sw_locked_hint')}</span>
    </span>
  );
}

/** Global on/off switch of one rule or skill. Staging the artifact default again clears the override ("inherit"). */
export function GlobalSwitch({ item }: { item: SwitchItem }) {
  const v = useV();
  const { stage } = useStaging();
  const result = useResult(item, null);
  if (item.locked) return <LockIcon />;
  return (
    <StatusSwitch
      checked={result.on}
      aria-label={v('lr_switch_aria', { id: item.id })}
      data-switch={item.id}
      onClick={(event) => event.stopPropagation()}
      onCheckedChange={(next) => {
        stage({ kind: item.kind, id: item.id, workspaceId: null, state: next === item.defaultOn ? 'inherit' : next ? 'on' : 'off' }, item.global);
      }}
    />
  );
}

/** On/off switch of a project rule. It belongs to one repo, so the switch is that repo's choice and there is no global one. */
export function RepoSwitch({ item, workspaceId }: { item: SwitchItem; workspaceId: string }) {
  const v = useV();
  const { stage } = useStaging();
  const result = useResult(item, workspaceId);
  return (
    <StatusSwitch
      checked={result.on}
      aria-label={v('lr_repo_switch_aria', { id: item.id })}
      data-switch={item.id}
      onClick={(event) => event.stopPropagation()}
      onCheckedChange={(next) => {
        stage({ kind: item.kind, id: item.id, workspaceId, state: next === item.defaultOn ? 'inherit' : next ? 'on' : 'off' }, storedChoice(item, workspaceId));
      }}
    />
  );
}
