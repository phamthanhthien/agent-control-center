import { AppLink as Link } from '@/components/common/AppLink';
import { usePathname, useAppRouter as useRouter, useSearchParams } from '@/hooks/useAppRouter';
import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/common/Icon';
import { Badge } from '@/components/ui/badge';
import { LiveBadge, useLiveRefresh } from '@/components/common/Live';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Tip } from '@/components/common/Tip';
import { Tag } from '@/components/ui/tag';
import { badgeVariants } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { FormSelect } from '@/components/common/FormSelect';
import { CodeCopy } from '@/components/common/CodeCopy';
import { Confirm } from '@/components/common/Confirm';
import { StatCard } from '@/components/common/StatCard';
import { Label } from '@/components/ui/label';
import { HintLine, L, useV } from '@/hooks/useT';
import { R, useRedact } from '@/components/common/Redact';
import { S } from '@/lib/i18n/sessions';
import { SESSIONS_PAGE_SIZE, SESSIONS_PAGE_SIZES, compactTokens, fullDuration, sortOf, sortingOf, type SessionsSort } from '@/lib/sessions-list';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { HoverText } from '@/components/common/HoverText';
import {
  DataTable,
  DataTableColumnHeader,
  DataTablePager,
  DataTableViewOptions,
  type ColumnVisibility,
  type DataTableColumnDef,
  type DataTableFeatures,
} from '@/components/ui/data-table';
import type { Column, Table as TanTable } from '@tanstack/react-table';
import type { HookHealthRow, HookRowStatus, SessionRow, SessionsKpis, SessionsPageData } from '@/services/api/types';
import { MorphIcon } from '@/components/common/MorphIcon';
import { LabelSortHead } from './SortHead';
import { SectionMotion, Stagger, StaggerItem } from '@/components/common/SectionMotion';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Card } from '@/components/ui/card';
import { DayClock, RulesChip, StatusChip, ToolCell, fmtDur, toolInfo, useS, useSRich } from '@/components/common/SessionsCommon';
import { useEnabledAgents } from '@/components/layout/EnabledAgents';

const STATUSES = ['running', 'idle', 'ended', 'error'] as const;

/** Filters live in the query string so the server can filter and page the whole list. A new filter goes back to page 1. */
function useListNav() {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const go = (next: URLSearchParams) => {
    const q = next.toString();
    router.replace(q ? `${pathname}?${q}` : pathname, { scroll: false });
  };
  return {
    setParam(key: string, value: string | null) {
      const next = new URLSearchParams(search.toString());
      if (!value || (value === '30' && key === 'range') || (value === String(SESSIONS_PAGE_SIZE) && key === 'size')) next.delete(key);
      else next.set(key, value);
      next.delete('page');
      go(next);
    },
    /** A new order starts again at page 1; no sort goes back to live first and newest activity. */
    setSort(sort: SessionsSort | null) {
      const next = new URLSearchParams(search.toString());
      if (sort) {
        next.set('sort', sort.key);
        if (sort.desc) next.delete('dir');
        else next.set('dir', 'asc');
      } else {
        next.delete('sort');
        next.delete('dir');
      }
      next.delete('page');
      go(next);
    },
    setPage(page: number) {
      const next = new URLSearchParams(search.toString());
      if (page <= 1) next.delete('page');
      else next.set('page', String(page));
      go(next);
    },
    /** Drops every filter and the page; the chosen page size and order stay. */
    clear() {
      const keep = new URLSearchParams();
      for (const key of ['size', 'sort', 'dir']) {
        const value = search.get(key);
        if (value) keep.set(key, value);
      }
      go(keep);
    },
  };
}

function Kpis({ kpis }: { kpis: SessionsKpis }) {
  const s = useS();
  const n = kpis.today;
  const got = kpis.withRules;
  return (
    <Stagger className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="Summary">
      <StaggerItem>
        <StatCard label={s('s.k.today')} value={n} sub={s('s.k.run', { n: kpis.running })} href="?range=0" live={kpis.running > 0} />
      </StaggerItem>
      <StaggerItem>
        <StatCard
          label={s('s.k.rules')}
          value={n ? `${Math.round((got / n) * 100)}%` : '—'}
          sub={`${got} ${s('s.k.of', { n })}`}
          href="?range=0&norules=1"
          tip="rules_source"
        />
      </StaggerItem>
      <StaggerItem>
        <StatCard
          label={s('s.k.locked')}
          value={kpis.locked}
          sub={s('s.k.open')}
          href="?locked=1&range=0"
          tone={kpis.locked ? 'text-error' : ''}
          tip="locked_edit"
        />
      </StaggerItem>
      <StaggerItem>
        <StatCard label={s('s.k.fail')} value={kpis.failures} sub={s('s.k.across', { n })} href="?range=0" tone={kpis.failures ? 'text-error' : ''} />
      </StaggerItem>
    </Stagger>
  );
}

const HEALTH_ORDER: Record<HookRowStatus, number> = { bad: 0, ok: 1, off: 2 };

function HealthStatus({ status }: { status: HookRowStatus }) {
  const s = useS();
  if (status === 'ok')
    return (
      <StatusBadge kind="synced">
        <Icon n="check" />
        {s('s.hh.ok')}
      </StatusBadge>
    );
  if (status === 'bad')
    return (
      <StatusBadge kind="drift">
        <Icon n="alert" />
        {s('s.hh.bad')}
      </StatusBadge>
    );
  return (
    <StatusBadge kind="disabled">
      <Icon n="minus" />
      {s('s.hh.off')}
    </StatusBadge>
  );
}

/** "5m ago" relative to the server's clock (`nowMs`), or "never" for a hook that has not reported. */
function HealthAgo({ iso, nowMs }: { iso: string | null; nowMs: number }) {
  const s = useS();
  if (!iso) return <>{s('s.hh.never')}</>;
  const mins = Math.max(0, Math.round((nowMs - new Date(iso).getTime()) / 60000));
  const x = mins < 1 ? '<1m' : mins < 60 ? `${mins}m` : mins < 1440 ? `${Math.round(mins / 60)}h` : `${Math.round(mins / 1440)}d`;
  return <>{s('s.hh.ago', { x })}</>;
}

function HealthScope({ scope }: { scope: HookHealthRow['scope'] }) {
  const s = useS();
  return <>{scope ? s(`s.hh.scope.${scope === 'user' ? 'user' : 'ws'}`) : '—'}</>;
}

function HealthTodo({ h }: { h: HookHealthRow }) {
  const s = useS();
  return (
    <>
      {h.todo === 'none' ? s('s.hh.none') : s(`s.hh.${h.todo}`, { t: h.tool })}
      {h.problem ? <span className="mono ml-1 text-xs">({h.problem})</span> : null}
    </>
  );
}

const healthRowId = (h: HookHealthRow) => `${h.tool}/${h.surface ?? ''}/${h.repo}`;

/** Hook-health columns. Only "last seen" depends on the server clock, so the defs are rebuilt when `nowMs` moves. */
function healthColumnsAt(nowMs: number): DataTableColumnDef<HookHealthRow>[] {
  return [
    {
      id: 'tool',
      accessorFn: (h) => h.tool,
      header: ({ column }) => <LabelSortHead column={column} k="s.c.tool" />,
      cell: ({ row }) => (
        <span className="flex items-center gap-1.5">
          <ToolCell tool={row.original.tool} />
          {row.original.surface ? <Tag>{row.original.surface === 'ide' ? 'IDE' : 'CLI'}</Tag> : null}
        </span>
      ),
      meta: { cellClassName: 'whitespace-nowrap' },
    },
    {
      id: 'repo',
      accessorFn: (h) => h.repo,
      header: ({ column }) => <LabelSortHead column={column} k="s.c.repo" />,
      cell: ({ row }) => <R kind="repo">{row.original.repo}</R>,
      meta: { cellClassName: 'mono text-xs' },
    },
    {
      id: 'scope',
      enableSorting: false,
      header: () => <L t={S['s.hh.scope']!} />,
      cell: ({ row }) => <HealthScope scope={row.original.scope} />,
      meta: { cellClassName: 'text-muted-foreground' },
    },
    {
      id: 'last',
      accessorFn: (h) => (h.lastSeenAt ? new Date(h.lastSeenAt).getTime() : 0),
      sortDescFirst: true,
      header: ({ column }) => <LabelSortHead column={column} k="s.hh.last" />,
      cell: ({ row }) => <HealthAgo iso={row.original.lastSeenAt} nowMs={nowMs} />,
      meta: { cellClassName: 'whitespace-nowrap text-muted-foreground' },
    },
    {
      id: 'p95',
      accessorFn: (h) => h.p95Ms ?? -1,
      sortDescFirst: true,
      header: ({ column }) => (
        <DataTableColumnHeader column={column} sortLabel="p95">
          p95
        </DataTableColumnHeader>
      ),
      cell: ({ row }) => (row.original.p95Ms === null ? '—' : `${row.original.p95Ms} ms`),
      meta: { align: 'right', cellClassName: 'mono text-xs whitespace-nowrap tabular-nums' },
    },
    {
      id: 'status',
      accessorFn: (h) => HEALTH_ORDER[h.status],
      header: ({ column }) => <LabelSortHead column={column} k="s.c.status" />,
      cell: ({ row }) => <HealthStatus status={row.original.status} />,
    },
    {
      id: 'todo',
      enableSorting: false,
      header: () => <L t={S['s.hh.todo']!} />,
      cell: ({ row }) => <HealthTodo h={row.original} />,
      meta: { cellClassName: 'text-[13px] text-muted-foreground' },
    },
  ];
}

/**
 * Hook health: a summary bar (working · not reporting · off) that opens into the table. It starts open only when a hook
 * needs attention or no repo is registered, and Off rows stay behind a toggle so they never fill the bottom of the page.
 */
function HealthTable({ rows, nowMs }: { rows: HookHealthRow[]; nowMs: number }) {
  const s = useS();
  const count = (st: HookRowStatus) => rows.filter((h) => h.status === st).length;
  const ok = count('ok');
  const bad = count('bad');
  const off = count('off');
  const [open, setOpen] = useState(bad > 0 || rows.length === 0);
  const [showOff, setShowOff] = useState(false);
  const sorted = useMemo(() => [...rows].sort((a, b) => HEALTH_ORDER[a.status] - HEALTH_ORDER[b.status]), [rows]);
  const shown = showOff ? sorted : sorted.filter((h) => h.status !== 'off');
  const healthColumns = useMemo(() => healthColumnsAt(nowMs), [nowMs]);
  return (
    <Collapsible id="health" render={<Card size="flat" />} open={open} onOpenChange={setOpen}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
        <span className="flex items-center gap-1">
          <CollapsibleTrigger className="flex cursor-pointer list-none items-center gap-2 rounded-sm text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
            <Icon n="chev" className={cn('size-4 text-muted-foreground transition-transform', open && 'rotate-90')} />
            <L t={S['s.hh.t']!} as="h2" className="text-[15px] font-semibold" />
          </CollapsibleTrigger>
          <Tip k="hook_health" />
        </span>
        {rows.length ? (
          <span className="flex flex-wrap items-center gap-1.5" aria-live="polite">
            {ok ? (
              <StatusBadge kind="synced">
                <Icon n="check" />
                {s('s.hh.sum.ok', { n: ok })}
              </StatusBadge>
            ) : null}
            {bad ? (
              <StatusBadge kind="drift">
                <Icon n="alert" />
                {s('s.hh.sum.bad', { n: bad })}
              </StatusBadge>
            ) : null}
            {off ? (
              <StatusBadge kind="disabled">
                <Icon n="minus" />
                {s('s.hh.sum.off', { n: off })}
              </StatusBadge>
            ) : null}
          </span>
        ) : null}
        <span className="mono ml-auto hidden text-xs text-muted-foreground sm:inline">acc hooks status</span>
      </div>
      <CollapsibleContent className="border-t">
        {shown.length ? <DataTable columns={healthColumns} data={shown} getRowId={healthRowId} layout="auto" density="compact" /> : null}
        {rows.length === 0 ? (
          <p className="px-4 py-6 text-center text-[13px] text-muted-foreground">
            <L t={S['s.hh.empty']!} />
          </p>
        ) : null}
        {off ? (
          <div className={cn('px-4 py-2', shown.length && 'border-t')}>
            <Button type="button" variant="ghost" size="compact" aria-expanded={showOff} onClick={() => setShowOff((v) => !v)}>
              <MorphIcon n={showOff ? 'eyeoff' : 'eye'} />
              {showOff ? s('s.hh.hideoff') : s('s.hh.showoff', { n: off })}
            </Button>
          </div>
        ) : null}
      </CollapsibleContent>
    </Collapsible>
  );
}

function PageSize({ value, onChange }: { value: number; onChange: (size: number) => void }) {
  const s = useS();
  return (
    <div className="flex items-center gap-1.5">
      <span aria-hidden="true">{s('s.pg.rows')}</span>
      <div role="group" aria-label={s('s.pg.size')} className="inline-flex overflow-hidden rounded-md border">
        {SESSIONS_PAGE_SIZES.map((n) => (
          <button
            key={n}
            type="button"
            aria-pressed={value === n}
            onClick={() => onChange(n)}
            className="mono cursor-pointer px-2 py-0.5 text-xs tabular-nums hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none aria-pressed:bg-accent aria-pressed:text-accent-foreground"
          >
            {n}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Columns that narrow screens hide. The details icon of a row lists their values while one of them is not on screen. */
const DETAIL_COLUMNS = ['started', 'duration', 'mode', 'turns', 'calls', 'files', 'rules', 'locked'] as const;

function DayAt({ iso, d }: { iso: string; d: number }) {
  return (
    <span suppressHydrationWarning>
      <DayClock iso={iso} d={d} />
    </span>
  );
}

/** Everything a row knows, for the details icon: what the hidden columns would show, in full. */
function SessionDetails({ x }: { x: SessionRow }) {
  const s = useS();
  const lines: [string, ReactNode][] = [
    [s('s.c.mode'), [x.mode, x.model].filter(Boolean).join(' · ') || '—'],
    [s('s.c.start'), <DayAt key="start" iso={x.startedAt} d={x.startD} />],
    [s('s.lastat', { x: '' }).trim(), <DayAt key="last" iso={x.lastEventAt} d={x.d} />],
    [s('s.c.dur'), x.status === 'running' ? s('s.dur.live', { x: fullDuration(x.durationMs) }) : fullDuration(x.durationMs)],
    [s('s.c.turns'), x.turns.toLocaleString('en-US')],
    [s('s.c.calls'), x.fail ? `${x.calls.toLocaleString('en-US')} (${s('s.fail.n', { n: x.fail })})` : x.calls.toLocaleString('en-US')],
    [s('s.c.files'), x.files.toLocaleString('en-US')],
    [s('s.c.tokens'), x.tokens === null ? s('s.notokens') : x.tokens.toLocaleString('en-US')],
    [s('s.c.rules'), s(`s.rules.${x.rules}`)],
    [s('s.c.locked'), x.locked ? s('s.lockedn', { n: x.locked }) : '—'],
  ];
  return (
    <span className="block">
      <span className="mb-1 block font-semibold">{s('s.details')}</span>
      <span className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
        {lines.map(([k, v]) => (
          <Fragment key={k}>
            <span className="text-muted-foreground">{k}</span>
            <span className="min-w-0 font-medium break-words tabular-nums">{v}</span>
          </Fragment>
        ))}
      </span>
    </span>
  );
}

/**
 * Two-line Session cell: tool, source pills, compact tokens and the details icon on one line; the prompt preview on
 * the next. The preview shows its full text on hover; the details icon shows every value of the row.
 */
function SessionCell({ x, table }: { x: SessionRow; table: TanTable<DataTableFeatures, SessionRow> }) {
  const s = useS();
  const mask = useRedact();
  const [label, icon] = toolInfo(x.tool);
  const shown = (id: string) => table.getColumn(id)?.getIsVisible() ?? false;
  // A column switched off in the Columns menu is hidden at every width; the others only below their breakpoint.
  const userHid = DETAIL_COLUMNS.some((id) => !shown(id));
  const tokensCol = shown('tokens');
  return (
    <>
      <span className="flex min-w-0 items-center gap-1.5">
        <Link
          className="flex min-w-0 items-center gap-1.5 rounded-sm font-medium hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          href={`/sessions/${encodeURIComponent(x.id)}`}
        >
          <Icon n={icon} className="text-muted-foreground" />
          <span className="truncate">{label}</span>
        </Link>
        {x.alerts?.map((a, i) => (
          <span
            key={i}
            className={a.severity === 'critical' ? 'rounded-full bg-error/10 px-2 text-xs text-error' : 'rounded-full bg-drift/10 px-2 text-xs text-drift'}
          >
            {a.kind}
          </span>
        ))}
        {x.inferred ? (
          <Tip k="inferred_session" className={cn(badgeVariants({ variant: 'tag', size: 'sm' }), 'shrink-0')}>
            {s('s.inferred')}
          </Tip>
        ) : null}
        {x.imported ? (
          <Badge variant="tag" size="sm">
            {s('s.imported')}
          </Badge>
        ) : null}
        {x.acp ? (
          <Badge variant="tagOn" size="sm">
            {s('s.acp')}
          </Badge>
        ) : null}
        {x.subagent ? (
          <HoverText always tip={x.subagent} className={cn(badgeVariants({ variant: 'tag', size: 'sm' }), 'w-auto shrink-0')}>
            {s('s.sub')}
          </HoverText>
        ) : null}
        <span className="ml-auto flex shrink-0 items-center gap-1 pl-1">
          {x.tokens !== null ? (
            <HoverText
              always
              tip={s('s.tokens', { n: x.tokens.toLocaleString('en-US') })}
              className={cn('mono text-[11px] whitespace-nowrap text-muted-foreground tabular-nums', tokensCol && '2xl:hidden')}
            >
              {s('s.tok.short', { n: compactTokens(x.tokens) })}
            </HoverText>
          ) : null}
          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  aria-label={s('s.details')}
                  data-no-row-click
                  className={cn(
                    'grid size-5 cursor-help place-items-center rounded-sm text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                    !userHid && '2xl:hidden'
                  )}
                />
              }
            >
              <Icon n="info" className="size-3.5" />
            </TooltipTrigger>
            <TooltipContent side="right" align="start" className="max-w-[22rem]">
              <SessionDetails x={x} />
            </TooltipContent>
          </Tooltip>
        </span>
      </span>
      {x.title ? (
        <HoverText tip={mask(x.title)} className="mt-0.5 text-xs text-muted-foreground">
          <R>{x.title}</R>
        </HoverText>
      ) : null}
    </>
  );
}

/** One-line start; a chat that went on across days gets a small marker. The hover shows the start and last activity. */
function StartedCell({ x }: { x: SessionRow }) {
  const s = useS();
  const spans = x.startD !== x.d;
  const tip = (
    <>
      {s('s.started', { x: '' }).trim()} <DayAt iso={x.startedAt} d={x.startD} />
      {'\n'}
      {s('s.lastat', { x: '' }).trim()} <DayAt iso={x.lastEventAt} d={x.d} />
    </>
  );
  return (
    <HoverText always tip={tip}>
      <span className="flex min-w-0 items-center gap-1" suppressHydrationWarning>
        <span className="truncate">
          <DayClock iso={x.startedAt} d={x.startD} />
        </span>
        {spans ? (
          <>
            <Icon n="history" className="size-3 shrink-0 text-running" />
            <span className="sr-only">
              {s('s.last')} <DayClock iso={x.lastEventAt} d={x.d} />
            </span>
          </>
        ) : null}
      </span>
    </HoverText>
  );
}

function RepoCell({ x }: { x: SessionRow }) {
  const mask = useRedact();
  if (x.originPath && x.repo === 'unassigned')
    return (
      <HoverText always tip={mask(x.originPath)}>
        <R kind="repo">{x.originPath.split('/').filter(Boolean).pop() ?? x.originPath}</R>
      </HoverText>
    );
  return (
    <HoverText tip={<R kind="repo">{x.repo}</R>}>
      <R kind="repo">{x.repo}</R>
    </HoverText>
  );
}

/** Sortable header with the short label on screen and the full name on hover and for screen readers. */
function SortHead({ column, k, full }: { column: Column<DataTableFeatures, SessionRow, unknown>; k: string; full?: string }) {
  const s = useS();
  return (
    <DataTableColumnHeader column={column} title={full ? s(full) : undefined} sortLabel={s('s.sort.by', { c: s(full ?? k) })}>
      <L t={S[k]!} />
    </DataTableColumnHeader>
  );
}

function Head({ k, full, tip }: { k: string; full?: string; tip?: string }) {
  const s = useS();
  return (
    <span className="inline-flex min-w-0 items-center" title={full ? s(full) : undefined}>
      <L t={S[k]!} className="truncate" />
      {tip ? <Tip k={tip} /> : null}
    </span>
  );
}

/** Tighter horizontal padding than the shared table cell, so the narrow number columns fit their content. */
const PAD = 'px-2.5';

/**
 * Columns of the session list (fixed table layout) with the breakpoints they show from. At the default columns and a
 * 16rem sidebar the Session column keeps about 150px at 1024px and 185px or more from 1280px, so the table never
 * scrolls sideways. Duration and the number columns are wide enough for their header and its sort arrow.
 */
const SESSION_COLUMNS: DataTableColumnDef<SessionRow>[] = [
  {
    id: 'session',
    enableHiding: false,
    enableSorting: false,
    header: () => <Head k="s.c.session" />,
    cell: ({ row, table }) => <SessionCell x={row.original} table={table} />,
    meta: { className: PAD, cellClassName: 'h-auto py-2' },
  },
  {
    id: 'repo',
    enableSorting: false,
    header: () => <Head k="s.c.repo" />,
    cell: ({ row }) => <RepoCell x={row.original} />,
    meta: { className: cn(PAD, 'w-[120px]'), cellClassName: 'mono text-xs' },
  },
  {
    id: 'started',
    accessorFn: (x) => x.startedAt,
    sortDescFirst: true,
    header: ({ column }) => <SortHead column={column} k="s.c.start" />,
    cell: ({ row }) => <StartedCell x={row.original} />,
    meta: { className: cn(PAD, 'hidden w-[112px] sm:table-cell md:hidden lg:table-cell'), cellClassName: 'text-xs whitespace-nowrap text-muted-foreground' },
  },
  {
    id: 'duration',
    accessorFn: (x) => x.durationMs,
    sortDescFirst: true,
    header: ({ column }) => <SortHead column={column} k="s.c.dur" />,
    cell: ({ row }) => {
      const x = row.original;
      return <DurationCell x={x} />;
    },
    meta: { className: cn(PAD, 'hidden w-[96px] lg:table-cell'), cellClassName: 'mono text-xs whitespace-nowrap tabular-nums' },
  },
  {
    id: 'mode',
    enableSorting: false,
    header: () => <Head k="s.c.mode" />,
    cell: ({ row }) => {
      const text = [row.original.mode, row.original.model].filter(Boolean).join(' · ') || '—';
      return <HoverText tip={text}>{text}</HoverText>;
    },
    meta: { className: cn(PAD, 'hidden w-[180px] 2xl:table-cell'), cellClassName: 'mono text-xs text-muted-foreground' },
  },
  {
    id: 'turns',
    accessorFn: (x) => x.turns,
    sortDescFirst: true,
    header: ({ column }) => <SortHead column={column} k="s.c.turns" />,
    cell: ({ row }) => row.original.turns,
    meta: { className: cn(PAD, 'hidden w-[72px] xl:table-cell'), cellClassName: 'mono text-xs tabular-nums', align: 'right' },
  },
  {
    id: 'calls',
    accessorFn: (x) => x.calls,
    sortDescFirst: true,
    header: ({ column }) => <SortHead column={column} k="s.c.calls.short" full="s.c.calls" />,
    cell: ({ row }) => <CallsCell x={row.original} />,
    meta: { className: cn(PAD, 'hidden w-[76px] xl:table-cell'), cellClassName: 'mono text-xs whitespace-nowrap tabular-nums', align: 'right' },
  },
  {
    id: 'files',
    accessorFn: (x) => x.files,
    sortDescFirst: true,
    header: ({ column }) => <SortHead column={column} k="s.c.files.short" full="s.c.files" />,
    cell: ({ row }) => row.original.files,
    meta: { className: cn(PAD, 'hidden w-[72px] xl:table-cell'), cellClassName: 'mono text-xs tabular-nums', align: 'right' },
  },
  {
    id: 'tokens',
    accessorFn: (x) => x.tokens,
    sortDescFirst: true,
    header: ({ column }) => <SortHead column={column} k="s.c.tokens" />,
    cell: ({ row }) => <TokensCell x={row.original} />,
    meta: { className: cn(PAD, 'hidden w-[84px] 2xl:table-cell'), cellClassName: 'mono text-xs whitespace-nowrap tabular-nums', align: 'right' },
  },
  {
    id: 'rules',
    enableSorting: false,
    header: () => <Head k="s.c.rules" tip="rules_source" />,
    cell: ({ row }) => <RulesChip source={row.original.rules} short />,
    meta: { className: cn(PAD, 'hidden w-[112px] lg:table-cell') },
  },
  {
    id: 'locked',
    enableSorting: false,
    header: () => <Head k="s.c.locked.short" full="s.c.locked" tip="locked_edit" />,
    cell: ({ row }) => <LockedCell x={row.original} />,
    meta: { className: cn(PAD, 'hidden w-[80px] min-[1400px]:table-cell') },
  },
  {
    id: 'status',
    enableHiding: false,
    enableSorting: false,
    header: () => <Head k="s.c.status" />,
    cell: ({ row }) => <StatusChip status={row.original.status} />,
    meta: { className: cn(PAD, 'w-[112px]') },
  },
];

/** Tokens is off by default: the Session cell already shows the compact count, and the width goes to the prompt. */
const SESSION_COLUMN_DEFAULTS: ColumnVisibility = { tokens: false };
const SESSION_COLUMNS_KEY = 'acc-sessions-columns';
const COLUMN_LABEL: Record<string, string> = {
  repo: 's.c.repo',
  started: 's.c.start',
  duration: 's.c.dur',
  mode: 's.c.mode',
  turns: 's.c.turns',
  calls: 's.c.calls',
  files: 's.c.files',
  tokens: 's.c.tokens',
  rules: 's.c.rules',
  locked: 's.c.locked',
};

function DurationCell({ x }: { x: SessionRow }) {
  const s = useS();
  const full = fullDuration(x.durationMs);
  return (
    <HoverText always tip={x.status === 'running' ? s('s.dur.live', { x: full }) : full}>
      {fmtDur(x.durationMs)}
      {x.status === 'running' ? '…' : ''}
    </HoverText>
  );
}

function CallsCell({ x }: { x: SessionRow }) {
  const s = useS();
  if (!x.fail) return <>{x.calls}</>;
  return (
    <HoverText always tip={`${s('s.c.calls')}: ${x.calls.toLocaleString('en-US')}, ${s('s.fail.n', { n: x.fail })}`}>
      {x.calls} <span className="text-error">({x.fail})</span>
    </HoverText>
  );
}

function TokensCell({ x }: { x: SessionRow }) {
  const s = useS();
  if (x.tokens === null) return <span className="text-muted-foreground">—</span>;
  return (
    <HoverText always tip={s('s.tokens', { n: x.tokens.toLocaleString('en-US') })}>
      {compactTokens(x.tokens)}
    </HoverText>
  );
}

function LockedCell({ x }: { x: SessionRow }) {
  const s = useS();
  if (!x.locked) return <span className="text-muted-foreground">—</span>;
  return (
    <StatusBadge kind="error" tip="locked_edit">
      <Icon n="lock" />
      <span className="tabular-nums">{x.locked}</span>
      <span className="sr-only">{s('s.lockedn', { n: x.locked })}</span>
    </StatusBadge>
  );
}

export function SessionsView({ data }: { data: SessionsPageData }) {
  const s = useS();
  const v = useV();
  const rich = useSRich();
  const router = useRouter();
  const { setParam, setPage, setSort, clear: clearParams } = useListNav();
  // New sessions and status changes show up without a reload while the tab is visible.
  const live = useLiveRefresh({ enabled: true, stamp: data.stamp });
  const { state, sessions, health } = data;
  const { range, repo, tool, feature, status, noRules, locked, subagents } = data.filters;
  const rows = sessions;
  const sorting = useMemo(() => sortingOf(data.sort), [data.sort]);
  const features = data.features;
  const bad = health.filter((h) => h.status === 'bad');
  const first = bad[0];
  const filtered = range !== 30 || Boolean(repo || tool || feature || status) || noRules || locked || subagents;
  // The filter lists the tools that are switched on. Sessions of a tool switched off later stay in the list (browse all).
  const agents = useEnabledAgents();
  const tools = useMemo(() => agents.picker(tool), [agents, tool]);

  const sel = (id: string, label: string, value: string, key: string, items: [string, string][], size: 'sm' | 'default' = 'default') => {
    const empty = items.find(([v]) => v === '');
    const options = (empty ? items.filter(([v]) => v !== '') : items).map(([v, l]) => ({ value: v, label: l }));
    return (
      <>
        <Label className="sr-only" htmlFor={id}>
          {label}
        </Label>
        <FormSelect
          id={id}
          size={size}
          value={value}
          allowEmpty={Boolean(empty)}
          emptyLabel={empty?.[1]}
          onValueChange={(v) => setParam(key, v || null)}
          options={options}
          triggerClassName="max-w-[220px]"
        />
      </>
    );
  };

  const toggle = (on: boolean, key: string, icon: 'alert' | 'lock' | 'gitbranch', text: string) => (
    <Button
      type="button"
      size="compact"
      variant="outline"
      aria-pressed={on}
      onClick={() => setParam(key, on ? null : '1')}
      className="rounded-full text-muted-foreground aria-pressed:border-primary/40 aria-pressed:bg-primary/10 aria-pressed:text-primary dark:aria-pressed:bg-primary/15"
    >
      <Icon n={icon} />
      <L t={S[text]!} />
    </Button>
  );

  return (
    <div data-page="sessions" className="mx-auto max-w-[1440px] space-y-4">
      <SectionMotion index={0} className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">
            <L t={S['s.title']!} />
            <Tip k="sessions" />
          </h1>
          <HintLine t={S['hint.s.sub']!} className="text-[13px] text-muted-foreground" />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <LiveBadge state={live} />
          <span className="mono hidden text-xs text-muted-foreground lg:inline">acc sessions list</span>
          <Button variant="secondary" type="button" onClick={() => router.refresh()}>
            <Icon n="refresh" />
            <L t={S['s.refresh']!} />
          </Button>
        </div>
      </SectionMotion>

      {state === 'data' && first ? (
        <SectionMotion
          index={1}
          className="flex items-start gap-3 rounded-lg border px-4 py-3"
          style={{ borderColor: 'color-mix(in oklab,var(--drift) 40%,transparent)', background: 'color-mix(in oklab,var(--drift) 10%,transparent)' }}
          role="status"
        >
          <Icon n="alert" className="mt-0.5 text-drift" />
          <div className="min-w-0 flex-1 text-[13px]">
            <p>
              <b>
                {rich('s.ban.t', { tool: toolInfo(first.tool)[0], repo: <R kind="repo">{first.repo}</R> })}
                {bad.length > 1 ? s('s.ban.more', { n: bad.length - 1 }) : ''}
              </b>
              <Tip k="hook_health" />
            </p>
            <p className="text-muted-foreground">{first.tool === 'codex' ? <L t={S['s.ban.d']!} /> : s('s.ban.d2', { tool: toolInfo(first.tool)[0] })}</p>
          </div>
          <Button variant="secondary" size="compact" className="shrink-0" render={<a href="#health" />} nativeButton={false}>
            <L t={S['s.ban.a']!} />
          </Button>
        </SectionMotion>
      ) : null}

      {state === 'nohooks' ? (
        <SectionMotion index={1}>
          <Card size="flat" render={<section />} className="px-6 py-10 text-center" aria-labelledby="h-nohooks">
            <span className="mx-auto grid size-10 place-items-center rounded-full bg-muted text-muted-foreground">
              <Icon n="plug" />
            </span>
            <h2 id="h-nohooks" className="mt-3 text-[15px] font-semibold">
              <L t={S['s.nh.t']!} />
            </h2>
            <L t={S['s.nh.d']!} as="p" className="mx-auto mt-1 max-w-lg text-[13px] text-muted-foreground" />
            <CodeCopy cmd="acc hooks install --all" className="mx-auto mt-4 max-w-md py-2 text-left" />
            <div className="mt-4 flex justify-center gap-2">
              <Confirm
                k="installHooks"
                cli="acc hooks install --all"
                trigger={
                  <Button type="button" variant="default">
                    <Icon n="plug" />
                    <L t={S['s.nh.b']!} />
                  </Button>
                }
              />
              <Button variant="secondary" render={<Link href="/library/hooks" />} nativeButton={false}>
                <L t={S['s.nh.l']!} />
              </Button>
            </div>
          </Card>
        </SectionMotion>
      ) : null}

      {state === 'noevents' || state === 'silent' ? (
        <SectionMotion index={1}>
          <Card size="flat" render={<section />} className="px-6 py-10 text-center" aria-labelledby="h-noev">
            <span
              className={`mx-auto grid size-10 place-items-center rounded-full ${state === 'silent' ? 'text-drift' : 'bg-primary/15 text-primary'}`}
              style={state === 'silent' ? { background: 'color-mix(in oklab,var(--drift) 14%,transparent)' } : undefined}
            >
              <Icon n="messages" />
            </span>
            <h2 id="h-noev" className="mt-3 text-[15px] font-semibold">
              <L t={S[state === 'silent' ? 's.v.silent' : 's.ne.t']!} />
            </h2>
            <L t={S[state === 'silent' ? 's.ban.d' : 's.ne.d']!} as="p" className="mx-auto mt-1 max-w-lg text-[13px] text-muted-foreground" />
            <CodeCopy cmd="acc hooks status" className="mx-auto mt-4 max-w-md py-2 text-left" />
          </Card>
        </SectionMotion>
      ) : null}

      {state === 'data' ? (
        <div className="space-y-4">
          <Kpis kpis={data.kpis} />
          <SectionMotion index={2}>
            <Card size="flat" render={<section />} className="overflow-hidden" aria-labelledby="h-list">
              <DataTable
                columns={SESSION_COLUMNS}
                data={rows}
                getRowId={(x) => x.id}
                columnVisibility={{ storageKey: SESSION_COLUMNS_KEY, defaults: SESSION_COLUMN_DEFAULTS }}
                sorting={{ state: sorting, onChange: (next) => setSort(sortOf(next)), manual: true }}
                pagination={{ mode: 'server', pageIndex: data.page - 1, pageSize: data.pageSize, rowCount: data.total, onPageChange: (i) => setPage(i + 1) }}
                onRowClick={(x) => router.push(`/sessions/${encodeURIComponent(x.id)}`)}
                rowClassName="hover:bg-accent/50"
                empty={
                  <>
                    <L t={S['s.none']!} />{' '}
                    <Button type="button" variant="link" size="xs" className="px-0 underline" onClick={clearParams}>
                      <L t={S['s.f.clear']!} />
                    </Button>
                  </>
                }
                toolbar={(table) => (
                  <>
                    <div className="flex flex-wrap items-center gap-2 px-4 py-3">
                      <h2 id="h-list" className="mr-auto flex items-baseline gap-2 text-[15px] font-semibold">
                        <L t={S['s.list']!} />
                        <span className="mono text-xs font-medium text-muted-foreground tabular-nums">{data.total.toLocaleString('en-US')}</span>
                      </h2>
                      {sel('f-repo', s('s.f.repo'), repo, 'repo', [['', s('s.all.repo')], ...data.repos.map((r): [string, string] => [r, r])])}
                      {sel('f-tool', s('s.f.tool'), tool, 'tool', [['', s('s.all.tool')], ...tools.map((k): [string, string] => [k, toolInfo(k)[0]])])}
                      {sel('f-range', s('s.f.range'), String(range), 'range', [
                        ['0', s('s.r.today')],
                        ['7', s('s.r.7')],
                        ['30', s('s.r.30')],
                        ['180', s('s.r.180')],
                      ])}
                      {sel('f-status', s('s.f.status'), status, 'status', [
                        ['', s('s.all.status')],
                        ['attention', 'Needs attention'],
                        ...STATUSES.map((k): [string, string] => [k, s(`s.st.${k}`)]),
                      ])}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 border-t bg-muted/40 px-4 py-2">
                      <span className="mr-1 text-xs text-muted-foreground">{s('s.f.more')}</span>
                      {toggle(noRules, 'norules', 'alert', 's.f.norules')}
                      {toggle(locked, 'locked', 'lock', 's.f.locked')}
                      {toggle(subagents, 'sub', 'gitbranch', 's.f.sub')}
                      {features.length || feature
                        ? sel(
                            'f-feature',
                            v('se_feature'),
                            feature,
                            'feature',
                            [['', v('se_feature_all')], ...[...new Set([...features, ...(feature ? [feature] : [])])].map((f): [string, string] => [f, f])],
                            'sm'
                          )
                        : null}
                      <span className="ml-auto flex items-center gap-1.5">
                        {filtered ? (
                          <Button type="button" variant="ghost" size="compact" onClick={clearParams}>
                            <Icon n="x" />
                            {s('s.f.reset')}
                          </Button>
                        ) : null}
                        <DataTableViewOptions
                          table={table}
                          label={s('s.cols')}
                          title={s('s.cols.t')}
                          resetLabel={s('s.cols.reset')}
                          hint={s('s.cols.hint')}
                          columnLabel={(c) => s(COLUMN_LABEL[c.id] ?? c.id)}
                        />
                      </span>
                    </div>
                  </>
                )}
                footer={(table) => (
                  <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t px-4 py-2 text-xs text-muted-foreground">
                    <span className="tabular-nums">{s('s.show', { a: rows.length, b: data.total })}</span>
                    <DataTablePager
                      table={table}
                      label={s('s.pg.label')}
                      prev={s('s.pg.prev')}
                      next={s('s.pg.next')}
                      pageOf={(p, n) => s('s.pg.of', { p, n })}
                    />
                    <span className="flex flex-wrap items-center gap-x-4 gap-y-2">
                      {data.total > SESSIONS_PAGE_SIZES[0] || data.pageSize !== SESSIONS_PAGE_SIZE ? (
                        <PageSize value={data.pageSize} onChange={(n) => setParam('size', String(n))} />
                      ) : null}
                      <L t={S['s.foot']!} />
                    </span>
                  </div>
                )}
              />
            </Card>
          </SectionMotion>
        </div>
      ) : null}

      {state !== 'nohooks' ? (
        <SectionMotion index={3}>
          <HealthTable rows={health} nowMs={data.nowMs} />
        </SectionMotion>
      ) : null}
    </div>
  );
}
