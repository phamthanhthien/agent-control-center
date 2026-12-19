import { AppLink as Link } from '@/components/common/AppLink';
import { useAppRouter as useRouter } from '@/hooks/useAppRouter';
import { useMemo, useState, type ReactNode } from 'react';
import { FormSelect } from '@/components/common/FormSelect';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Confirm } from '@/components/common/Confirm';
import { Icon } from '@/components/common/Icon';
import { useV } from '@/hooks/useT';
import { R } from '@/components/common/Redact';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Tip } from '@/components/common/Tip';
import { Tag } from '@/components/ui/tag';
import { useStaging, type Choice } from '@/components/common/Staging';
import { restoreWorkspace, syncWorkspace } from '@/features/workspaces/lib/actions';
import { openDrift as openDriftEvents } from '@/features/workspaces/lib/monitor';
import type { MonitorData, MRepo } from '@/features/workspaces/lib/monitor';
import type { SwitchData } from '@/services/api/types';
import type { HandoffCard } from '@/services/api/types';
import type { HookHealthRow, SessionRow, WorkflowFeature } from '@/services/api/types';
import { DataTable, DataTableColumnHeader, type DataTableColumnDef } from '@/components/ui/data-table';
import { HoverText } from '@/components/common/HoverText';
import { SectionMotion, TabIndicator } from '@/components/common/SectionMotion';
import type { V4Key } from '@/lib/i18n/v4';
import { cn } from '@/lib/utils';
import { HandoffCardView } from '@/components/common/HandoffCard';
import { ADAPTERS, ADAPTER_BADGE, Ago, StatusChip, deliveryLabel, modeLabel } from '@/components/common/RepoCommon';
import { RulesChip, StatusChip as SessionStatusChip, ToolCell } from '@/components/common/SessionsCommon';
import { DecidedBy, ResultChip, LockIcon, storedChoice, switchItemOf, type SwitchItem } from '@/components/common/SwitchParts';
import { Segmented } from '@/components/common/Segmented';
import { Progress } from '@/components/ui/progress';
import { Card } from '@/components/ui/card';
import { REPO_TABS, type RepoTab } from './repo-tabs';
import { WorkspaceToolsCard } from './WorkspaceTools';
import { ProjectOnlyBadge, ProjectOnlyControl, usePo, type ProjectOnlyState } from './ProjectOnly';
import type { KeepOption } from '@/features/workspaces/lib/actions';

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
  /** Null while the thread is not read yet (the page does not wait for it). */
  handoff: HandoffCard | null;
  /** Project-only mode of this workspace and the global items the picker offers. */
  projectOnly: { setting: ProjectOnlyState; options: KeepOption[] };
  /** Loaded only for the Memory tab. A feature never imports another, so the page builds the tab (features/memory) and passes it in. */
  memory: { total: number; tab: ReactNode } | null;
  /** Loaded only for the Context budget tab, built by features/budget for the same reason. */
  budget: ReactNode | null;
  /** The Home line (features/workspaces), built by the page once the home of the workspace is read. Null when no home describes the repo. */
  home?: ReactNode;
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
      <SectionMotion index={0} className="flex items-start justify-between gap-4">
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
          {data.home ? <div className="mt-3">{data.home}</div> : null}{' '}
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
      </SectionMotion>

      {data.handoff ? (
        <SectionMotion index={1} className="mt-4">
          <HandoffCardView card={data.handoff} />
        </SectionMotion>
      ) : null}

      <div className="mt-5 flex gap-6 border-b" role="tablist" aria-label={repo.id}>
        {REPO_TABS.map((item) => (
          <Link
            key={item.id}
            role="tab"
            className="tab"
            data-motion=""
            href={`/workspaces/${encodeURIComponent(repo.id)}?tab=${item.id}`}
            aria-selected={item.id === tab}
            scroll={false}
          >
            {v(item.key)}
            {counts[item.id] ? <Tag>{counts[item.id]}</Tag> : null}
            {item.id === tab ? <TabIndicator layoutId="repo-tabs" /> : null}
          </Link>
        ))}
      </div>
      {/* Keyed by tab so each tab's content fades in when it opens. */}
      <SectionMotion as="section" key={tab} index={2} className="pt-5" role="tabpanel">
        {tab === 'rules' ? <RulesTab data={data} /> : null}
        {tab === 'tools' ? <ToolsTab data={data} /> : null}
        {tab === 'drift' ? <DriftTab data={data} /> : null}
        {tab === 'sessions' ? <SessionsTab data={data} /> : null}
        {tab === 'memory' && data.memory ? data.memory.tab : null}
        {tab === 'budget' ? data.budget : null}
        {tab === 'speckit' ? <SpeckitTab data={data} /> : null}
      </SectionMotion>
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

/** A column header from the v4 dictionary. */
function VHead({ k }: { k: V4Key }) {
  const v = useV();
  return <>{v(k)}</>;
}

/** One rule or skill of the Rules tab with its choices worked out, so the filter runs before the table renders. */
interface RuleRow {
  item: SwitchItem;
  repoId: string;
  /** This repo's choice, the staged one first. */
  own: Choice;
  /** The global choice, the staged one first. */
  global: Choice;
  /** The stored choice of this repo, the base the staging compares against. */
  stored: Choice;
  result: SwitchItem['table'][Choice]['inherit'];
  pending: boolean;
  /** Project-only mode keeps global rules and skills out of this repo, whatever the switches say; locked rules and the kept ones stay. */
  poState: 'kept' | 'hidden' | null;
}

const ruleRowId = (row: RuleRow) => `${row.item.kind}:${row.item.id}`;

/** Two-line cells need their own padding: the shared cell only sets a 36px height. */
const RULE_CELL = 'py-2.5';

const RULE_COLUMNS: DataTableColumnDef<RuleRow>[] = [
  {
    id: 'rule',
    accessorFn: (row) => (row.item.kind === 'rule' ? row.item.title : row.item.id),
    header: ({ column }) => (
      <DataTableColumnHeader column={column}>
        <VHead k="ws_col_rule" />
      </DataTableColumnHeader>
    ),
    cell: ({ row }) => <RuleNameCell row={row.original} />,
    meta: { cellClassName: RULE_CELL },
  },
  {
    id: 'global',
    enableSorting: false,
    header: () => <VHead k="ws_col_global" />,
    cell: ({ row }) => <RuleGlobalCell row={row.original} />,
    meta: { className: 'w-28', cellClassName: cn(RULE_CELL, 'text-xs') },
  },
  {
    id: 'repo',
    enableSorting: false,
    header: () => <VHead k="ws_col_repo" />,
    cell: ({ row }) => <RuleChoiceCell row={row.original} />,
    meta: { className: 'w-56', cellClassName: RULE_CELL },
  },
  {
    id: 'result',
    enableSorting: false,
    header: () => <VHead k="ws_col_result" />,
    cell: ({ row }) => <ResultChip on={row.original.result.on} />,
    meta: { className: 'w-24', cellClassName: RULE_CELL },
  },
  {
    id: 'by',
    enableSorting: false,
    header: () => <VHead k="ws_col_by" />,
    cell: ({ row }) => <RuleByCell row={row.original} />,
    meta: { className: 'w-36', cellClassName: cn(RULE_CELL, 'text-xs') },
  },
];

const ruleRowProps = (row: RuleRow) => ({ className: row.result.on ? '' : 'text-muted-foreground', 'data-rule': row.item.id });

function RulesTab({ data }: { data: RepoPageData }) {
  const v = useV();
  const { staged, choice } = useStaging();
  const [show, setShow] = useState<Show>('all');
  const repoId = data.repo.id;
  const projectOnly = data.projectOnly.setting;
  // This repo's own project rules and Spec Kit skills only: another repo's are never on here.
  const rows = [...data.switches.rules, ...data.switches.skills]
    .map((entry) => switchItemOf(data.switches, entry))
    .filter((item) => (!item.projectWorkspace || item.projectWorkspace === repoId) && (!item.speckit || item.speckit.repos.some((repo) => repo.id === repoId)));
  const kit = data.switches.speckit.repos.find((repo) => repo.id === repoId);
  // Counts follow the stored state; the pending bar already shows what is staged.
  const results = rows.map((item) => item.table[item.global][storedChoice(item, repoId)]);
  const on = results.filter((r) => r.on).length;
  const set = rows.filter((item) => storedChoice(item, repoId) !== 'inherit').length;
  const stagedHere = new Set(staged.filter((s) => s.workspaceId === repoId).map((s) => `${s.kind}:${s.id}`));
  // The same choices as useChoice/useResult (staged first, then stored), worked out here so the Show filter can drop rows.
  const lines: RuleRow[] = rows
    .map((item) => {
      const stored = storedChoice(item, repoId);
      const own = choice(item.kind, item.id, repoId) ?? stored;
      const global = choice(item.kind, item.id, null) ?? item.global;
      const isGlobal = !item.projectWorkspace && !item.speckit && !item.locked;
      const kept = projectOnly.keep.some((entry) => entry.kind === item.kind && entry.id === item.id);
      return {
        item,
        repoId,
        own,
        global,
        stored,
        result: item.table[global][own],
        pending: stagedHere.has(`${item.kind}:${item.id}`),
        poState: projectOnly.on && isGlobal ? (kept ? 'kept' : 'hidden') : null,
      } satisfies RuleRow;
    })
    .filter((line) => !(show === 'on' && !line.result.on) && !(show === 'set' && line.own === 'inherit'));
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
          <DataTable columns={RULE_COLUMNS} data={lines} getRowId={ruleRowId} layout="auto" density="compact" rowProps={ruleRowProps} />
        )}
      </Card>
    </>
  );
}

function RuleNameCell({ row }: { row: RuleRow }) {
  const v = useV();
  const po = usePo();
  const { item, result, poState } = row;
  return (
    <>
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
    </>
  );
}

function RuleGlobalCell({ row }: { row: RuleRow }) {
  const v = useV();
  const { item, global } = row;
  const globalResult = item.table[global].inherit;
  return (
    <>
      {item.projectWorkspace ? '—' : globalResult.on ? v('sw_on') : v('sw_off')} {global !== 'inherit' && !item.locked ? <Tag>{v('sw_changed')}</Tag> : null}
    </>
  );
}

function RuleChoiceCell({ row }: { row: RuleRow }) {
  const v = useV();
  const { stage } = useStaging();
  const { item, repoId, own, stored } = row;
  const label: Record<Choice, string> = { inherit: v('sw_inherit'), on: v('sw_on'), off: v('sw_off') };
  if (item.locked)
    return (
      // Same height as the switch next to it, so locked rows line up with the others.
      <span className="inline-flex h-8 items-center gap-1.5 px-1 text-xs text-muted-foreground">
        <LockIcon />
        {v('sw_locked')}
      </span>
    );
  return (
    <Segmented
      aria-label={item.id}
      value={own}
      onValueChange={(next) => stage({ kind: item.kind, id: item.id, workspaceId: repoId, state: next as Choice }, stored)}
      options={(['inherit', 'on', 'off'] as const).map((choice) => ({ value: choice, label: label[choice] }))}
    />
  );
}

function RuleByCell({ row }: { row: RuleRow }) {
  const v = useV();
  return row.pending ? <StatusBadge kind="primary">{v('sw_pending')}</StatusBadge> : <DecidedBy by={row.result.decidedBy} kind={row.item.kind} />;
}
/* ---- AI tools ---- */

/** One enabled AI tool of the workspace and what it reported. */
interface ToolRow {
  adapter: (typeof ADAPTERS)[number];
  enabled: boolean;
  wrote: boolean;
  hook: 'ok' | 'bad' | 'off';
}

const TOOL_COLUMNS: DataTableColumnDef<ToolRow>[] = [
  {
    id: 'tool',
    accessorFn: (row) => row.adapter.name,
    header: ({ column }) => (
      <DataTableColumnHeader column={column}>
        <VHead k="ws_tools_col_tool" />
      </DataTableColumnHeader>
    ),
    cell: ({ row }) => {
      const { adapter } = row.original;
      return (
        <span className="inline-flex items-center gap-2 font-medium">
          <span className={`grid size-5 place-items-center rounded-md text-[10px] font-semibold ${ADAPTER_BADGE[adapter.chart]}`}>{adapter.letter}</span>
          {adapter.name}
        </span>
      );
    },
  },
  {
    id: 'state',
    enableSorting: false,
    header: () => <VHead k="ws_tools_state" />,
    cell: ({ row }) => <ToolStateCell row={row.original} />,
  },
  {
    id: 'writes',
    enableSorting: false,
    header: () => <VHead k="ws_tools_col_writes" />,
    cell: ({ row }) => row.original.adapter.out,
    meta: { cellClassName: 'mono text-xs text-muted-foreground' },
  },
  {
    id: 'hooks',
    enableSorting: false,
    header: () => <VHead k="ws_tools_col_hooks" />,
    cell: ({ row }) => <ToolHooksCell row={row.original} />,
  },
];

const toolRowId = (row: ToolRow) => row.adapter.id;

function ToolStateCell({ row }: { row: ToolRow }) {
  const v = useV();
  return <StatusBadge kind={row.enabled ? (row.wrote ? 'synced' : 'drift') : 'disabled'}>{row.enabled ? v('sw_on') : v('sw_off')}</StatusBadge>;
}

function ToolHooksCell({ row }: { row: ToolRow }) {
  const v = useV();
  if (!row.enabled) return <span className="text-xs text-muted-foreground">—</span>;
  if (row.hook === 'ok') return <StatusBadge kind="synced">{v('ws_hooks_reporting')}</StatusBadge>;
  if (row.hook === 'bad') return <StatusBadge kind="error">{v('ws_hooks_silent')}</StatusBadge>;
  return <span className="text-xs text-muted-foreground">{v('ws_hooks_none')}</span>;
}

function ToolsTab({ data }: { data: RepoPageData }) {
  const v = useV();
  const { monitor, repo, health } = data;
  const tools = useMemo<ToolRow[]>(
    () =>
      ADAPTERS.filter((adapter) => monitor.targets.find((t) => t.id === adapter.id)?.enabled).map((adapter) => {
        const target = monitor.targets.find((t) => t.id === adapter.id);
        const rows = health.filter((h) => h.tool === adapter.id && h.repo === repo.id);
        return {
          adapter,
          enabled: target?.enabled ?? false,
          wrote: repo.adapters.includes(adapter.id),
          hook: rows.some((h) => h.status === 'ok') ? 'ok' : rows.some((h) => h.status === 'bad') ? 'bad' : 'off',
        };
      }),
    [monitor.targets, health, repo.id, repo.adapters]
  );
  return (
    <>
      <p className="text-xs text-muted-foreground">{v('ws_tools_hint')}</p>
      <Card size="flat" className="mt-4 overflow-hidden">
        <DataTable columns={TOOL_COLUMNS} data={tools} getRowId={toolRowId} layout="auto" density="compact" />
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

/** A repo session with the clock of the read, so the time cells need no closure over the page data. */
interface RepoSessionRow {
  s: SessionRow;
  nowMs: number;
}

const SESSION_COLUMNS: DataTableColumnDef<RepoSessionRow>[] = [
  {
    id: 'tool',
    enableSorting: false,
    header: () => <VHead k="ws_sessions_col_tool" />,
    cell: ({ row }) => {
      const { s } = row.original;
      return (
        <>
          <Link href={`/sessions/${encodeURIComponent(s.id)}`} className="hover:underline">
            <ToolCell tool={s.tool} />
          </Link>
          {s.title ? (
            <HoverText tip={s.title} className="max-w-[36ch] text-xs text-muted-foreground">
              <R>{s.title}</R>
            </HoverText>
          ) : null}
        </>
      );
    },
  },
  {
    id: 'started',
    accessorFn: (row) => row.s.startedAt,
    sortDescFirst: true,
    header: ({ column }) => (
      <DataTableColumnHeader column={column}>
        <VHead k="ws_sessions_col_started" />
      </DataTableColumnHeader>
    ),
    cell: ({ row }) => <SessionStartedCell row={row.original} />,
    meta: { cellClassName: 'text-muted-foreground' },
  },
  {
    id: 'rules',
    enableSorting: false,
    header: () => <VHead k="ws_sessions_col_rules" />,
    cell: ({ row }) => <RulesChip source={row.original.s.rules} />,
  },
  {
    id: 'calls',
    accessorFn: (row) => row.s.calls,
    sortDescFirst: true,
    header: ({ column }) => (
      <DataTableColumnHeader column={column}>
        <VHead k="ws_sessions_col_calls" />
      </DataTableColumnHeader>
    ),
    cell: ({ row }) => row.original.s.calls,
    meta: { align: 'right', cellClassName: 'tabular-nums' },
  },
  {
    id: 'files',
    accessorFn: (row) => row.s.files,
    sortDescFirst: true,
    header: ({ column }) => (
      <DataTableColumnHeader column={column}>
        <VHead k="ws_sessions_col_files" />
      </DataTableColumnHeader>
    ),
    cell: ({ row }) => row.original.s.files,
    meta: { align: 'right', cellClassName: 'tabular-nums' },
  },
  {
    id: 'status',
    enableSorting: false,
    header: () => <VHead k="ws_sessions_col_status" />,
    cell: ({ row }) => <SessionStatusChip status={row.original.s.status} />,
  },
];

const sessionRowId = (row: RepoSessionRow) => row.s.id;

function SessionStartedCell({ row }: { row: RepoSessionRow }) {
  const v = useV();
  const { s, nowMs } = row;
  return (
    <>
      <Ago iso={s.startedAt} nowMs={nowMs} />
      {s.startD !== s.d ? (
        <span className="block text-xs">
          {v('ws_sessions_last')} <Ago iso={s.lastEventAt} nowMs={nowMs} />
        </span>
      ) : null}
    </>
  );
}

function SessionsTab({ data }: { data: RepoPageData }) {
  const v = useV();
  const nowMs = data.monitor.nowMs;
  const rows = useMemo(() => data.sessions.slice(0, 20).map((s) => ({ s, nowMs })), [data.sessions, nowMs]);
  if (rows.length === 0)
    return (
      <Card size="flat" className="px-4 py-10 text-center text-[13px] text-muted-foreground">
        {v('ws_sessions_none')}
      </Card>
    );
  return (
    <>
      <Card size="flat" className="overflow-hidden">
        <DataTable columns={SESSION_COLUMNS} data={rows} getRowId={sessionRowId} layout="auto" density="compact" rowClassName="hover:bg-accent/40" />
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
