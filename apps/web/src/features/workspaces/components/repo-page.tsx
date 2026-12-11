'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { FormSelect } from '@/components/common/form-select';
import { Button } from '@acc/ui/components/button';
import { Label } from '@acc/ui/components/label';
import { Confirm } from '@/components/common/confirm';
import { Icon } from '@/components/common/icon';
import { useV } from '@/lib/i18n/use-i18n';
import { R } from '@/components/common/redact';
import { StatusBadge } from '@/components/common/status-badge';
import { Tip } from '@/components/common/tip';
import { Tag } from '@acc/ui/components/tag';
import { useStaging, type Choice } from '@/components/common/staging';
import { restoreWorkspace, syncWorkspace } from '@/lib/server/actions';
import { openDrift as openDriftEvents } from '@/lib/drift';
import type { MonitorData, MRepo } from '@/lib/server/monitor';
import type { SwitchData, SwitchRule, SwitchSkill } from '@/lib/server/switches';
import type { HandoffCard } from '@/lib/server/handoff';
import type { HookHealthRow, SessionRow, WorkflowFeature } from '@/lib/server/sessions';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/common/data-table';
import { HandoffCardView } from '@/components/common/handoff-card';
import { ADAPTERS, ADAPTER_BADGE, Ago, StatusChip, deliveryLabel, modeLabel } from '@/components/common/repo-common';
import { RulesChip, StatusChip as SessionStatusChip, ToolCell } from '@/components/common/sessions-common';
import { DecidedBy, ResultChip, LockIcon, storedChoice, useChoice, useResult, type SwitchItem } from '@/components/common/switch-parts';
import { Segmented } from '@/components/common/segmented';
import { Progress } from '@acc/ui/components/progress';
import { Card } from '@acc/ui/components/card';
import { REPO_TABS, type RepoTab } from './repo-tabs';
import { WorkspaceToolsCard } from './workspace-tools';
import { ProjectOnlyBadge, ProjectOnlyControl, usePo, type ProjectOnlyState } from './project-only';
import type { KeepOption } from '@acc/cli';

/** What the workspace page needs from the monitor read; the other workspaces' files, runs and rules stay on the server. */
export type RepoMonitor = Pick<MonitorData, 'nowMs' | 'rulesVersion' | 'targets' | 'drift' | 'driftFiles'>;

export interface RepoPageData {
  monitor: RepoMonitor;
  repo: MRepo;
  repoIds: string[];
  tab: RepoTab;
  switches: SwitchData;
  sessions: SessionRow[];
  health: HookHealthRow[];
  features: WorkflowFeature[];
  handoff: HandoffCard;
  /** Project-only mode of this workspace and the global items the picker offers. */
  projectOnly: { setting: ProjectOnlyState; options: KeepOption[] };
  /** Loaded only for the Memory tab. A feature never imports another, so the page builds the tab (features/memory) and passes it in. */
  memory: { total: number; tab: ReactNode } | null;
  /** Loaded only for the Context budget tab, built by features/budget for the same reason. */
  budget: ReactNode | null;
}

export function RepoPage({ data }: { data: RepoPageData }) {
  const v = useV();
  const router = useRouter();
  const { monitor, repo, tab } = data;
  const open = openDriftEvents(monitor, repo.id);
  const counts: Partial<Record<RepoTab, number>> = { drift: open.length, sessions: data.sessions.length, memory: data.memory?.total };
  const sync = `acc sync ${repo.id}`;
  return (
    <div data-page="repo" className="mx-auto max-w-6xl pb-28">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-3">
            <Label className="sr-only" htmlFor="repo-switcher">
              {v('ws_switcher')}
            </Label>
            <FormSelect
              id="repo-switcher"
              value={repo.id}
              triggerClassName="mono -ml-1 max-w-full h-auto border-0 bg-transparent px-1 text-xl font-semibold shadow-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
              onValueChange={(id) => router.push(`/workspaces/${encodeURIComponent(id)}?tab=${tab}`)}
              options={data.repoIds.map((id) => ({ value: id, label: id }))}
            />
            <StatusChip status={repo.status} drift={repo.drift} />
            {data.projectOnly.setting.on ? <ProjectOnlyBadge /> : null}
          </div>
          <p className="mt-1 flex flex-wrap gap-x-4 text-[13px] text-muted-foreground">
            <span className="mono">
              <R kind="repo">{repo.displayPath}</R>
            </span>
            {repo.branch ? (
              <span>
                {v('ws_branch')} <span className="mono">{repo.branch}</span>
              </span>
            ) : null}
            <span>
              {deliveryLabel(repo.delivery)} · {modeLabel(repo.contentMode)}
            </span>
            <span>{repo.lastSyncAt ? <SyncedAgo iso={repo.lastSyncAt} nowMs={monitor.nowMs} /> : v('ws_never')}</span>
          </p>
          <div className="mt-3">
            <ProjectOnlyControl workspaceId={repo.id} state={data.projectOnly.setting} options={data.projectOnly.options} />
          </div>
        </div>
        <Confirm
          k="syncRepo"
          repo={repo.id}
          vars={{ adapters: monitor.targets.filter((t) => t.enabled).map((t) => ADAPTERS.find((a) => a.id === t.id)?.name ?? t.id) }}
          action={syncWorkspace.bind(null, repo.id)}
          trigger={
            <Button type="button" variant="default" className="shrink-0">
              <Tip raw={sync}>
                <span className="inline-flex items-center gap-1.5">
                  <Icon n="refresh" />
                  {v('ws_sync')}
                </span>
              </Tip>
            </Button>
          }
        />
      </div>

      <div className="mt-4">
        <HandoffCardView card={data.handoff} />
      </div>

      <div className="mt-5 flex gap-6 border-b" role="tablist" aria-label={repo.id}>
        {REPO_TABS.map((item) => (
          <Link
            key={item.id}
            role="tab"
            className="tab"
            href={`/workspaces/${encodeURIComponent(repo.id)}?tab=${item.id}`}
            aria-selected={item.id === tab}
            scroll={false}
          >
            {v(item.key)}
            {counts[item.id] ? <Tag>{counts[item.id]}</Tag> : null}
          </Link>
        ))}
      </div>
      <section className="pt-5" role="tabpanel">
        {tab === 'rules' ? <RulesTab data={data} /> : null}
        {tab === 'tools' ? <ToolsTab data={data} /> : null}
        {tab === 'drift' ? <DriftTab data={data} /> : null}
        {tab === 'sessions' ? <SessionsTab data={data} /> : null}
        {tab === 'memory' && data.memory ? data.memory.tab : null}
        {tab === 'budget' ? data.budget : null}
        {tab === 'speckit' ? <SpeckitTab data={data} /> : null}
      </section>
    </div>
  );
}

function SyncedAgo({ iso, nowMs }: { iso: string; nowMs: number }) {
  const v = useV();
  return (
    <>
      {v('ws_synced')} <Ago iso={iso} nowMs={nowMs} />
    </>
  );
}

/* ---- Rules ---- */

type Show = 'all' | 'on' | 'set';

function itemOf(entry: SwitchRule | SwitchSkill): SwitchItem {
  return {
    kind: entry.kind,
    id: entry.id,
    title: entry.title,
    description: entry.description,
    locked: entry.locked,
    defaultOn: entry.defaultOn,
    global: entry.global,
    table: entry.table,
    workspaces: entry.workspaces.map((w) => ({ id: w.id, choice: w.choice })),
    sourcePath: entry.sourcePath,
    ...(entry.projectWorkspace ? { projectWorkspace: entry.projectWorkspace } : {}),
    ...('speckit' in entry && entry.speckit ? { speckit: entry.speckit } : {}),
  };
}

function RulesTab({ data }: { data: RepoPageData }) {
  const v = useV();
  const { staged } = useStaging();
  const [show, setShow] = useState<Show>('all');
  const repoId = data.repo.id;
  // This repo's own project rules and Spec Kit skills only: another repo's are never on here.
  const rows = [...data.switches.rules.map(itemOf), ...data.switches.skills.map(itemOf)].filter(
    (item) => (!item.projectWorkspace || item.projectWorkspace === repoId) && (!item.speckit || item.speckit.repos.some((repo) => repo.id === repoId))
  );
  const kit = data.switches.speckit.repos.find((repo) => repo.id === repoId);
  // Counts follow the stored state; the pending bar already shows what is staged.
  const results = rows.map((item) => item.table[item.global][storedChoice(item, repoId)]);
  const on = results.filter((r) => r.on).length;
  const set = rows.filter((item) => storedChoice(item, repoId) !== 'inherit').length;
  const stagedHere = new Set(staged.filter((s) => s.workspaceId === repoId).map((s) => `${s.kind}:${s.id}`));
  const options: [Show, string][] = [
    ['all', v('ws_show_all')],
    ['on', v('ws_show_on')],
    ['set', v('ws_show_set')],
  ];
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 space-y-1">
          <p className="text-[13px]">
            <b>{v('ws_sum_on', { n: on })}</b> · {v('ws_sum_off', { n: rows.length - on })} · {v('ws_sum_set', { n: set })}
          </p>
          <p className="max-w-2xl text-xs text-muted-foreground">{v('ws_rules_hint', { ws: repoId })}</p>
          <p className="text-xs text-muted-foreground" data-speckit-state>
            {kit?.installed
              ? v('ws_sk_installed', { version: kit.version ?? '?', n: kit.skills, integrations: kit.integrations.join(', ') || '—' })
              : v('ws_sk_not_set_up', { path: data.repo.path })}
          </p>
        </div>
        <Segmented value={show} onValueChange={(next) => setShow(next as Show)} options={options.map(([key, label]) => ({ value: key, label }))} />
      </div>
      <Card size="flat" className="mt-4 overflow-hidden">
        {rows.length === 0 ? (
          <p className="px-4 py-10 text-center text-[13px] text-muted-foreground">{v('lr_empty')}</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{v('ws_col_rule')}</TableHead>
                <TableHead className="w-28">{v('ws_col_global')}</TableHead>
                <TableHead className="w-56">{v('ws_col_repo')}</TableHead>
                <TableHead className="w-24">{v('ws_col_result')}</TableHead>
                <TableHead className="w-36">{v('ws_col_by')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((item) => (
                <RuleLine
                  key={`${item.kind}:${item.id}`}
                  item={item}
                  repoId={repoId}
                  show={show}
                  pending={stagedHere.has(`${item.kind}:${item.id}`)}
                  projectOnly={data.projectOnly.setting}
                />
              ))}
            </TableBody>
          </Table>
        )}
      </Card>
    </>
  );
}

function RuleLine({
  item,
  repoId,
  show,
  pending,
  projectOnly,
}: {
  item: SwitchItem;
  repoId: string;
  show: Show;
  pending: boolean;
  projectOnly: ProjectOnlyState;
}) {
  const v = useV();
  const po = usePo();
  // Project-only mode keeps global rules and skills out of this repo, whatever the switches say; locked rules and the kept ones stay.
  const isGlobal = !item.projectWorkspace && !item.speckit && !item.locked;
  const kept = projectOnly.keep.some((entry) => entry.kind === item.kind && entry.id === item.id);
  const poState = projectOnly.on && isGlobal ? (kept ? 'kept' : 'hidden') : null;
  const { stage } = useStaging();
  const result = useResult(item, repoId);
  const own = useChoice(item, repoId);
  const global = useChoice(item, null);
  const globalResult = item.table[global].inherit;
  if (show === 'on' && !result.on) return null;
  if (show === 'set' && own === 'inherit') return null;
  const stored = storedChoice(item, repoId);
  const label: Record<Choice, string> = { inherit: v('sw_inherit'), on: v('sw_on'), off: v('sw_off') };
  return (
    <TableRow className={result.on ? '' : 'text-muted-foreground'} data-rule={item.id}>
      {/* Two-line cells need their own padding: the shared cell only sets a 36px height. */}
      <TableCell className="py-2.5">
        <p className={`leading-5 font-medium ${result.on ? 'text-foreground' : ''}`}>{item.kind === 'rule' ? item.title : item.id}</p>
        <p className="mono mt-0.5 flex h-5 items-center gap-2 text-xs text-muted-foreground [&_[data-slot=tag]]:h-[18px] [&_[data-slot=tag]]:py-0">
          <span>
            {item.id}
            {item.kind === 'skill' ? ' · skill' : ''}
          </span>
          {item.projectWorkspace ? <Tag>{v('sw_project_rule')}</Tag> : null}
          {item.speckit ? <Tag title={v('ls_sk_switch_hint')}>Spec Kit · {item.speckit.source}</Tag> : null}
          {poState ? <Tag data-project-only={poState}>{po(poState === 'kept' ? 'po.row.kept' : 'po.row.hidden')}</Tag> : null}
        </p>
      </TableCell>
      <TableCell className="py-2.5 text-xs">
        {item.projectWorkspace ? '—' : globalResult.on ? v('sw_on') : v('sw_off')} {global !== 'inherit' && !item.locked ? <Tag>{v('sw_changed')}</Tag> : null}
      </TableCell>
      <TableCell className="py-2.5">
        {item.locked ? (
          // Same height as the switch next to it, so locked rows line up with the others.
          <span className="inline-flex h-8 items-center gap-1.5 px-1 text-xs text-muted-foreground">
            <LockIcon />
            {v('sw_locked')}
          </span>
        ) : (
          <Segmented
            aria-label={item.id}
            value={own}
            onValueChange={(next) => stage({ kind: item.kind, id: item.id, workspaceId: repoId, state: next as Choice }, stored)}
            options={(['inherit', 'on', 'off'] as const).map((choice) => ({ value: choice, label: label[choice] }))}
          />
        )}
      </TableCell>
      <TableCell className="py-2.5">
        <ResultChip on={result.on} />
      </TableCell>
      <TableCell className="py-2.5 text-xs">
        {pending ? <StatusBadge kind="primary">{v('sw_pending')}</StatusBadge> : <DecidedBy by={result.decidedBy} kind={item.kind} />}
      </TableCell>
    </TableRow>
  );
}

/* ---- AI tools ---- */

function ToolsTab({ data }: { data: RepoPageData }) {
  const v = useV();
  const { monitor, repo, health } = data;
  return (
    <>
      <p className="text-xs text-muted-foreground">{v('ws_tools_hint')}</p>
      <Card size="flat" className="mt-4 overflow-hidden">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{v('ws_tools_col_tool')}</TableHead>
              <TableHead>{v('ws_tools_state')}</TableHead>
              <TableHead>{v('ws_tools_col_writes')}</TableHead>
              <TableHead>{v('ws_tools_col_hooks')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {ADAPTERS.filter((adapter) => monitor.targets.find((t) => t.id === adapter.id)?.enabled).map((adapter) => {
              const target = monitor.targets.find((t) => t.id === adapter.id);
              const enabled = target?.enabled ?? false;
              const wrote = repo.adapters.includes(adapter.id);
              const rows = health.filter((h) => h.tool === adapter.id && h.repo === repo.id);
              const hook = rows.some((h) => h.status === 'ok') ? 'ok' : rows.some((h) => h.status === 'bad') ? 'bad' : 'off';
              return (
                <TableRow key={adapter.id}>
                  <TableCell>
                    <span className="inline-flex items-center gap-2 font-medium">
                      <span className={`grid size-5 place-items-center rounded-md text-[10px] font-semibold ${ADAPTER_BADGE[adapter.chart]}`}>
                        {adapter.letter}
                      </span>
                      {adapter.name}
                    </span>
                  </TableCell>
                  <TableCell>
                    <StatusBadge kind={enabled ? (wrote ? 'synced' : 'drift') : 'disabled'}>{enabled ? v('sw_on') : v('sw_off')}</StatusBadge>
                  </TableCell>
                  <TableCell className="mono text-xs text-muted-foreground">{adapter.out}</TableCell>
                  <TableCell>
                    {!enabled ? (
                      <span className="text-xs text-muted-foreground">—</span>
                    ) : hook === 'ok' ? (
                      <StatusBadge kind="synced">{v('ws_hooks_reporting')}</StatusBadge>
                    ) : hook === 'bad' ? (
                      <StatusBadge kind="error">{v('ws_hooks_silent')}</StatusBadge>
                    ) : (
                      <span className="text-xs text-muted-foreground">{v('ws_hooks_none')}</span>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </Card>
      <WorkspaceToolsCard workspaceId={repo.id} />
    </>
  );
}

/* ---- Drift ---- */

function DriftTab({ data }: { data: RepoPageData }) {
  const v = useV();
  const { monitor, repo } = data;
  const open = openDriftEvents(monitor, repo.id);
  return (
    <>
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">{v('ws_drift_hint')}</p>
        {open.length ? (
          <Confirm
            k="restore"
            repo={repo.id}
            vars={{ files: open.length, rulesVersion: monitor.rulesVersion ?? undefined }}
            action={restoreWorkspace.bind(null, repo.id)}
            trigger={
              <Button type="button" variant="secondary">
                {v('ws_drift_restore')}
              </Button>
            }
          />
        ) : null}
      </div>
      {open.length === 0 ? (
        <Card size="flat" className="mt-4 px-4 py-10 text-center">
          <Icon n="check" className="mx-auto size-8 text-synced" />
          <p className="mt-2 text-[13px]">{v('ws_drift_none')}</p>
        </Card>
      ) : (
        <Card size="flat" className="mt-4 divide-y">
          {open.map((d) => (
            <div key={d.id} className="flex items-center gap-3 px-4 py-3">
              <StatusBadge kind="drift">{v('ws_edited')}</StatusBadge>
              <span className="mono flex-1 truncate text-[13px]">{d.path}</span>
              <span className="mono text-xs text-muted-foreground">
                {v('ws_drift_expected')} {d.expected.slice(0, 7)} · {v('ws_drift_actual')} {(d.actual ?? '—').slice(0, 7)}
              </span>
            </div>
          ))}
        </Card>
      )}
    </>
  );
}

/* ---- Sessions ---- */

function SessionsTab({ data }: { data: RepoPageData }) {
  const v = useV();
  const rows = data.sessions.slice(0, 20);
  if (rows.length === 0)
    return (
      <Card size="flat" className="px-4 py-10 text-center text-[13px] text-muted-foreground">
        {v('ws_sessions_none')}
      </Card>
    );
  return (
    <>
      <Card size="flat" className="overflow-hidden">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{v('ws_sessions_col_tool')}</TableHead>
              <TableHead>{v('ws_sessions_col_started')}</TableHead>
              <TableHead>{v('ws_sessions_col_rules')}</TableHead>
              <TableHead className="text-right">{v('ws_sessions_col_calls')}</TableHead>
              <TableHead className="text-right">{v('ws_sessions_col_files')}</TableHead>
              <TableHead>{v('ws_sessions_col_status')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((s) => (
              <TableRow key={s.id} className="hover:bg-accent/40">
                <TableCell>
                  <Link href={`/sessions/${encodeURIComponent(s.id)}`} className="hover:underline">
                    <ToolCell tool={s.tool} />
                  </Link>
                  {s.title ? (
                    <span className="block max-w-[36ch] truncate text-xs text-muted-foreground">
                      <R>{s.title}</R>
                    </span>
                  ) : null}
                </TableCell>
                <TableCell className="text-muted-foreground">
                  <Ago iso={s.startedAt} nowMs={data.monitor.nowMs} />
                  {s.startD !== s.d ? (
                    <span className="block text-xs">
                      {v('ws_sessions_last')} <Ago iso={s.lastEventAt} nowMs={data.monitor.nowMs} />
                    </span>
                  ) : null}
                </TableCell>
                <TableCell>
                  <RulesChip source={s.rules} />
                </TableCell>
                <TableCell className="text-right tabular-nums">{s.calls}</TableCell>
                <TableCell className="text-right tabular-nums">{s.files}</TableCell>
                <TableCell>
                  <SessionStatusChip status={s.status} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
      <Link className="mt-3 inline-block text-[13px] text-primary hover:underline" href={`/sessions?repo=${encodeURIComponent(data.repo.id)}`}>
        {v('ws_sessions_all')}
      </Link>
    </>
  );
}

/* ---- Spec Kit ---- */

function SpeckitTab({ data }: { data: RepoPageData }) {
  const v = useV();
  const features = data.features;
  if (features.length === 0)
    return (
      <Card size="flat" className="px-4 py-10 text-center text-[13px] text-muted-foreground">
        {v('ws_speckit_none')}
      </Card>
    );
  return (
    <Card size="flat" className="divide-y">
      {features.map((f) => {
        const pct = f.tasksTotal ? Math.round((f.tasksDone / f.tasksTotal) * 100) : 0;
        return (
          <div key={f.id} className="px-4 py-3">
            <div className="flex items-center gap-4">
              <span className="mono flex-1 truncate text-[13px]">{f.id}</span>
              <Tag>{f.stage}</Tag>
              {f.skipClarify ? <Tag title="The spec went past clarify and spec.md has no Clarifications section">clarify skipped</Tag> : null}
              {f.agent ? <Tag title={f.agent.source === 'assigned' ? 'Assigned to the flow' : 'Tool of the latest linked session'}>{f.agent.id}</Tag> : null}
              <Progress value={pct} className="w-40 gap-0 [&_[data-slot=progress-track]]:h-1.5" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} />
              <span className="w-14 text-right text-xs text-muted-foreground">{f.tasksTotal ? `${f.tasksDone}/${f.tasksTotal}` : '—'}</span>
              <Link
                className="text-xs text-primary hover:underline"
                href={`/library/speckit/specs/${encodeURIComponent(data.repo.id)}/${encodeURIComponent(f.id)}`}
              >
                Flow
              </Link>
              <Link
                className="text-xs text-primary hover:underline"
                href={`/sessions?repo=${encodeURIComponent(data.repo.id)}&feature=${encodeURIComponent(f.id)}`}
              >
                {v('ws_speckit_open')}
              </Link>
            </div>
            {f.sessions.length > 0 ? (
              <ul className="mt-2 space-y-1 border-l pl-3 text-xs" aria-label={`Sessions linked to ${f.id}`}>
                {f.sessions.slice(0, 5).map((session) => (
                  <li key={session.id} className="flex items-center gap-3">
                    <ToolCell tool={session.tool} />
                    <Ago iso={session.startedAt} nowMs={data.monitor.nowMs} className="text-muted-foreground" />
                    <SessionStatusChip status={session.status} />
                    <Link className="text-primary hover:underline" href={`/sessions/${encodeURIComponent(session.id)}`}>
                      Open
                    </Link>
                  </li>
                ))}
                {f.sessions.length > 5 ? <li className="text-muted-foreground">+{f.sessions.length - 5} more</li> : null}
              </ul>
            ) : null}
          </div>
        );
      })}
    </Card>
  );
}
