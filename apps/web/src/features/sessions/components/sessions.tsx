'use client';

import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useMemo, useState } from 'react';
import { Button } from '@acc/ui/components/button';
import { Icon } from '@/components/common/icon';
import { Badge } from '@acc/ui/components/badge';
import { LiveBadge, useLiveRefresh } from '@/components/common/live';
import { StatusBadge } from '@/components/common/status-badge';
import { Tip } from '@/components/common/tip';
import { Tag } from '@acc/ui/components/tag';
import { badgeVariants } from '@acc/ui/components/badge';
import { cn } from '@acc/ui/lib/utils';
import { FormSelect } from '@/components/common/form-select';
import { CodeCopy } from '@/components/common/code-copy';
import { Confirm } from '@/components/common/confirm';
import { StatCard } from '@/components/common/stat-card';
import { Label } from '@acc/ui/components/label';
import { HintLine, L, useV } from '@/lib/i18n/use-i18n';
import { R, useRedact } from '@/components/common/redact';
import { S } from '@/lib/i18n/sessions';
import { SESSIONS_PAGE_SIZE, SESSIONS_PAGE_SIZES, compactTokens } from '@/lib/sessions-list';
import type { HookHealthRow, HookRowStatus, SessionRow, SessionsKpis, SessionsPageData } from '@/lib/server/sessions';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/common/data-table';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@acc/ui/components/collapsible';
import { Card } from '@acc/ui/components/card';
import { DayClock, RulesChip, StatusChip, ToolCell, fmtDur, toolInfo, useS, useSRich } from '@/components/common/sessions-common';
import { useEnabledAgents } from '@/components/layout/enabled-agents';

const STATUSES = ['running', 'idle', 'ended', 'error'] as const;

/**
 * Column widths of the session list (fixed table layout) and the breakpoints they show from. The sums leave the Session
 * column at least ~190px next to a 16rem sidebar, so the table never scrolls sideways from 1024px up.
 */
const COL = {
  session: '',
  repo: 'w-[120px]',
  start: 'hidden w-[120px] sm:table-cell md:hidden lg:table-cell',
  dur: 'hidden w-[72px] lg:table-cell',
  mode: 'hidden w-[180px] 2xl:table-cell',
  turns: 'hidden w-[52px] xl:table-cell',
  calls: 'hidden w-[64px] xl:table-cell',
  files: 'hidden w-[48px] xl:table-cell',
  rules: 'hidden w-[100px] lg:table-cell',
  locked: 'hidden w-[76px] xl:table-cell',
  status: 'w-[112px]',
} as const;
/** Tighter horizontal padding than the shared table cell, so the narrow number columns fit their content. */
const PAD = 'px-2.5';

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
    setPage(page: number) {
      const next = new URLSearchParams(search.toString());
      if (page <= 1) next.delete('page');
      else next.set('page', String(page));
      go(next);
    },
    /** Drops every filter and the page; the chosen page size stays. */
    clear() {
      const size = search.get('size');
      go(new URLSearchParams(size ? { size } : {}));
    },
  };
}

function Kpis({ kpis }: { kpis: SessionsKpis }) {
  const s = useS();
  const n = kpis.today;
  const got = kpis.withRules;
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="Summary">
      <StatCard label={s('s.k.today')} value={n} sub={s('s.k.run', { n: kpis.running })} href="?range=0" live={kpis.running > 0} />
      <StatCard
        label={s('s.k.rules')}
        value={n ? `${Math.round((got / n) * 100)}%` : '—'}
        sub={`${got} ${s('s.k.of', { n })}`}
        href="?range=0&norules=1"
        tip="rules_source"
      />
      <StatCard
        label={s('s.k.locked')}
        value={kpis.locked}
        sub={s('s.k.open')}
        href="?locked=1&range=0"
        tone={kpis.locked ? 'text-error' : ''}
        tip="locked_edit"
      />
      <StatCard label={s('s.k.fail')} value={kpis.failures} sub={s('s.k.across', { n })} href="?range=0" tone={kpis.failures ? 'text-error' : ''} />
    </div>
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
  const ago = (iso: string | null) => {
    if (!iso) return s('s.hh.never');
    const mins = Math.max(0, Math.round((nowMs - new Date(iso).getTime()) / 60000));
    const x = mins < 1 ? '<1m' : mins < 60 ? `${mins}m` : mins < 1440 ? `${Math.round(mins / 60)}h` : `${Math.round(mins / 1440)}d`;
    return s('s.hh.ago', { x });
  };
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
        {shown.length ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>
                  <L t={S['s.c.tool']!} />
                </TableHead>
                <TableHead>
                  <L t={S['s.c.repo']!} />
                </TableHead>
                <TableHead>
                  <L t={S['s.hh.scope']!} />
                </TableHead>
                <TableHead>
                  <L t={S['s.hh.last']!} />
                </TableHead>
                <TableHead className="text-right">p95</TableHead>
                <TableHead>
                  <L t={S['s.c.status']!} />
                </TableHead>
                <TableHead>
                  <L t={S['s.hh.todo']!} />
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((h) => (
                <TableRow key={`${h.tool}/${h.surface ?? ''}/${h.repo}`}>
                  <TableCell className="whitespace-nowrap">
                    <span className="flex items-center gap-1.5">
                      <ToolCell tool={h.tool} />
                      {h.surface ? <Tag>{h.surface === 'ide' ? 'IDE' : 'CLI'}</Tag> : null}
                    </span>
                  </TableCell>
                  <TableCell className="mono text-xs">
                    <R kind="repo">{h.repo}</R>
                  </TableCell>
                  <TableCell className="text-muted-foreground">{h.scope ? s(`s.hh.scope.${h.scope === 'user' ? 'user' : 'ws'}`) : '—'}</TableCell>
                  <TableCell className="whitespace-nowrap text-muted-foreground">{ago(h.lastSeenAt)}</TableCell>
                  <TableCell className="mono text-right text-xs whitespace-nowrap tabular-nums">{h.p95Ms === null ? '—' : `${h.p95Ms} ms`}</TableCell>
                  <TableCell>
                    <HealthStatus status={h.status} />
                  </TableCell>
                  <TableCell className="text-[13px] text-muted-foreground">
                    {h.todo === 'none' ? s('s.hh.none') : s(`s.hh.${h.todo}`, { t: h.tool })}
                    {h.problem ? <span className="mono ml-1 text-xs">({h.problem})</span> : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : null}
        {rows.length === 0 ? (
          <p className="px-4 py-6 text-center text-[13px] text-muted-foreground">
            <L t={S['s.hh.empty']!} />
          </p>
        ) : null}
        {off ? (
          <div className={cn('px-4 py-2', shown.length && 'border-t')}>
            <Button type="button" variant="ghost" size="compact" aria-expanded={showOff} onClick={() => setShowOff((v) => !v)}>
              <Icon n={showOff ? 'eyeoff' : 'eye'} />
              {showOff ? s('s.hh.hideoff') : s('s.hh.showoff', { n: off })}
            </Button>
          </div>
        ) : null}
      </CollapsibleContent>
    </Collapsible>
  );
}

function Pager({ page, total, pageSize, onPage }: { page: number; total: number; pageSize: number; onPage: (page: number) => void }) {
  const s = useS();
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  return (
    <nav className="flex items-center gap-2" aria-label={s('s.pg.label')}>
      <Button type="button" size="compact" variant="secondary" disabled={page <= 1} onClick={() => onPage(page - 1)}>
        {s('s.pg.prev')}
      </Button>
      <span className="whitespace-nowrap tabular-nums">{s('s.pg.of', { p: page, n: pages })}</span>
      <Button type="button" size="compact" variant="secondary" disabled={page >= pages} onClick={() => onPage(page + 1)}>
        {s('s.pg.next')}
      </Button>
    </nav>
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

/** Two-line Session cell: tool, source pills and compact tokens on one line; the prompt preview on the next. */
function SessionCell({ x }: { x: SessionRow }) {
  const s = useS();
  const mask = useRedact();
  const [label, icon] = toolInfo(x.tool);
  const meta = [x.mode, x.model].filter(Boolean).join(' · ');
  return (
    <>
      <span className="flex min-w-0 items-center gap-1.5">
        <Link
          className="flex min-w-0 items-center gap-1.5 rounded-sm font-medium hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          href={`/sessions/${encodeURIComponent(x.id)}`}
          title={meta || undefined}
        >
          <Icon n={icon} className="text-muted-foreground" />
          <span className="truncate">{label}</span>
        </Link>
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
          <Badge variant="tag" size="sm" title={x.subagent}>
            {s('s.sub')}
          </Badge>
        ) : null}
        {x.tokens !== null ? (
          <span
            className="mono ml-auto shrink-0 pl-1 text-[11px] whitespace-nowrap text-muted-foreground tabular-nums"
            title={s('s.tokens', { n: x.tokens.toLocaleString('en-US') })}
          >
            {s('s.tok.short', { n: compactTokens(x.tokens) })}
          </span>
        ) : null}
      </span>
      {x.title ? (
        <span className="mt-0.5 block truncate text-xs text-muted-foreground" title={mask(x.title)}>
          <R>{x.title}</R>
        </span>
      ) : null}
    </>
  );
}

/** One-line start; a chat that went on across days gets a small marker, and both times on hover. */
function StartedCell({ x }: { x: SessionRow }) {
  const s = useS();
  const day = (d: number) => (d === 0 ? s('s.today') : d === 1 ? s('s.yday') : s('s.dago', { n: d }));
  const clock = (iso: string) => {
    const t = new Date(iso);
    return `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
  };
  const spans = x.startD !== x.d;
  const title = [s('s.started', { x: `${day(x.startD)} ${clock(x.startedAt)}` }), s('s.lastat', { x: `${day(x.d)} ${clock(x.lastEventAt)}` })].join('\n');
  return (
    <span className="flex min-w-0 items-center gap-1" title={title} suppressHydrationWarning>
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
  );
}

export function SessionsView({ data }: { data: SessionsPageData }) {
  const s = useS();
  const v = useV();
  const rich = useSRich();
  const router = useRouter();
  const mask = useRedact();
  const { setParam, setPage, clear: clearParams } = useListNav();
  // New sessions and status changes show up without a reload while the tab is visible.
  const live = useLiveRefresh({ enabled: true, stamp: data.stamp });
  const { state, sessions, health } = data;
  const { range, repo, tool, feature, status, noRules, locked, subagents } = data.filters;
  const rows = sessions;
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
      <div className="flex flex-wrap items-end justify-between gap-3">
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
          <Button variant="secondary" render={<Link href="/threads" />} nativeButton={false}>
            <Icon n="gitbranch" />
            {v('page_threads')}
          </Button>
          <Button variant="secondary" type="button" onClick={() => router.refresh()}>
            <Icon n="refresh" />
            <L t={S['s.refresh']!} />
          </Button>
        </div>
      </div>

      {state === 'data' && first ? (
        <div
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
        </div>
      ) : null}

      {state === 'nohooks' ? (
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
      ) : null}

      {state === 'noevents' || state === 'silent' ? (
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
      ) : null}

      {state === 'data' ? (
        <div className="space-y-4">
          <Kpis kpis={data.kpis} />
          <Card size="flat" render={<section />} className="overflow-hidden" aria-labelledby="h-list">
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
              {sel('f-status', s('s.f.status'), status, 'status', [['', s('s.all.status')], ...STATUSES.map((k): [string, string] => [k, s(`s.st.${k}`)])])}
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
              {filtered ? (
                <Button type="button" variant="ghost" size="compact" className="ml-auto" onClick={clearParams}>
                  <Icon n="x" />
                  {s('s.f.reset')}
                </Button>
              ) : null}
            </div>
            <Table className="table-fixed">
              <TableHeader>
                <TableRow>
                  <TableHead className={cn(PAD, COL.session)}>
                    <L t={S['s.c.session']!} />
                  </TableHead>
                  <TableHead className={cn(PAD, COL.repo)}>
                    <L t={S['s.c.repo']!} />
                  </TableHead>
                  <TableHead className={cn(PAD, COL.start)}>
                    <L t={S['s.c.start']!} />
                  </TableHead>
                  <TableHead className={cn(PAD, COL.dur)}>
                    <L t={S['s.c.dur']!} />
                  </TableHead>
                  <TableHead className={cn(PAD, COL.mode)}>
                    <L t={S['s.c.mode']!} />
                  </TableHead>
                  <TableHead className={cn(PAD, COL.turns, 'text-right')}>
                    <L t={S['s.c.turns']!} />
                  </TableHead>
                  <TableHead className={cn(PAD, COL.calls, 'text-right')} title={s('s.c.calls')}>
                    <L t={S['s.c.calls.short']!} />
                  </TableHead>
                  <TableHead className={cn(PAD, COL.files, 'text-right')} title={s('s.c.files')}>
                    <L t={S['s.c.files.short']!} />
                  </TableHead>
                  <TableHead className={cn(PAD, COL.rules)}>
                    <L t={S['s.c.rules']!} />
                    <Tip k="rules_source" />
                  </TableHead>
                  <TableHead className={cn(PAD, COL.locked)} title={s('s.c.locked')}>
                    <L t={S['s.c.locked.short']!} />
                    <Tip k="locked_edit" />
                  </TableHead>
                  <TableHead className={cn(PAD, COL.status)}>
                    <L t={S['s.c.status']!} />
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((x) => (
                  <TableRow
                    key={x.id}
                    className="cursor-pointer hover:bg-accent/50"
                    onClick={(e) => {
                      if (!(e.target as HTMLElement).closest('a')) router.push(`/sessions/${encodeURIComponent(x.id)}`);
                    }}
                  >
                    <TableCell className={cn(PAD, 'h-auto py-2')}>
                      <SessionCell x={x} />
                    </TableCell>
                    <TableCell className={cn(PAD, 'mono truncate text-xs')}>
                      {x.originPath && x.repo === 'unassigned' ? (
                        <span title={mask(x.originPath)}>
                          <R kind="repo">{x.originPath.split('/').filter(Boolean).pop() ?? x.originPath}</R>
                        </span>
                      ) : (
                        <span title={mask(x.repo)}>
                          <R kind="repo">{x.repo}</R>
                        </span>
                      )}
                    </TableCell>
                    <TableCell className={cn(PAD, COL.start, 'text-xs whitespace-nowrap text-muted-foreground')}>
                      <StartedCell x={x} />
                    </TableCell>
                    <TableCell className={cn(PAD, COL.dur, 'mono text-xs whitespace-nowrap tabular-nums')}>
                      {fmtDur(x.durationMs)}
                      {x.status === 'running' ? '…' : ''}
                    </TableCell>
                    <TableCell className={cn(PAD, COL.mode, 'mono truncate text-xs text-muted-foreground')}>
                      {[x.mode, x.model].filter(Boolean).join(' · ') || '—'}
                    </TableCell>
                    <TableCell className={cn(PAD, COL.turns, 'mono text-right text-xs tabular-nums')}>{x.turns}</TableCell>
                    <TableCell className={cn(PAD, COL.calls, 'mono text-right text-xs whitespace-nowrap tabular-nums')}>
                      {x.calls}
                      {x.fail ? (
                        <>
                          {' '}
                          <span className="text-error" title={`${x.fail} failed`}>
                            ({x.fail})
                          </span>
                        </>
                      ) : null}
                    </TableCell>
                    <TableCell className={cn(PAD, COL.files, 'mono text-right text-xs tabular-nums')}>{x.files}</TableCell>
                    <TableCell className={cn(PAD, COL.rules)}>
                      <RulesChip source={x.rules} short />
                    </TableCell>
                    <TableCell className={cn(PAD, COL.locked)}>
                      {x.locked ? (
                        <StatusBadge kind="error" tip="locked_edit">
                          <Icon n="lock" />
                          <span className="tabular-nums">{x.locked}</span>
                          <span className="sr-only">{s('s.lockedn', { n: x.locked })}</span>
                        </StatusBadge>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell className={cn(PAD, COL.status)}>
                      <StatusChip status={x.status} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {rows.length === 0 ? (
              <div className="px-4 py-8 text-center text-[13px] text-muted-foreground">
                <L t={S['s.none']!} />{' '}
                <Button type="button" variant="link" size="xs" className="px-0 underline" onClick={clearParams}>
                  <L t={S['s.f.clear']!} />
                </Button>
              </div>
            ) : null}
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t px-4 py-2 text-xs text-muted-foreground">
              <span className="tabular-nums">{s('s.show', { a: rows.length, b: data.total })}</span>
              <Pager page={data.page} total={data.total} pageSize={data.pageSize} onPage={setPage} />
              <span className="flex flex-wrap items-center gap-x-4 gap-y-2">
                {data.total > SESSIONS_PAGE_SIZES[0] || data.pageSize !== SESSIONS_PAGE_SIZE ? (
                  <PageSize value={data.pageSize} onChange={(n) => setParam('size', String(n))} />
                ) : null}
                <L t={S['s.foot']!} />
              </span>
            </div>
          </Card>
        </div>
      ) : null}

      {state !== 'nohooks' ? <HealthTable rows={health} nowMs={data.nowMs} /> : null}
    </div>
  );
}
