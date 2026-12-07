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
import { R } from '@/components/common/redact';
import { S } from '@/lib/i18n/sessions';
import type { HookHealthRow, SessionsKpis, SessionsPageData } from '@/lib/server/sessions';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '@/components/common/data-table';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@acc/ui/components/collapsible';
import { Card } from '@acc/ui/components/card';
import { DayClock, RulesChip, StatusChip, ToolCell, fmtDur, toolInfo, useS, useSRich } from '@/components/common/sessions-common';
import { useEnabledAgents } from '@/components/layout/enabled-agents';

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
      if (!value || (value === '30' && key === 'range')) next.delete(key);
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
    clear: () => router.replace(pathname, { scroll: false }),
  };
}

function Kpis({ kpis }: { kpis: SessionsKpis }) {
  const s = useS();
  const n = kpis.today;
  const got = kpis.withRules;
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="Summary">
      <StatCard label={s('s.k.today')} value={n} sub={s('s.k.run', { n: kpis.running })} href="?range=0" />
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
      <StatCard label={s('s.k.fail')} value={kpis.failures} sub={s('s.k.across', { n })} href="?range=0" />
    </div>
  );
}

function HealthTable({ rows, nowMs }: { rows: HookHealthRow[]; nowMs: number }) {
  const s = useS();
  const [open, setOpen] = useState(true);
  const ago = (iso: string | null) => {
    if (!iso) return s('s.hh.never');
    const mins = Math.max(0, Math.round((nowMs - new Date(iso).getTime()) / 60000));
    const x = mins < 1 ? '<1m' : mins < 60 ? `${mins}m` : mins < 1440 ? `${Math.round(mins / 60)}h` : `${Math.round(mins / 1440)}d`;
    return s('s.hh.ago', { x });
  };
  return (
    <Collapsible id="health" render={<Card size="flat" />} open={open} onOpenChange={setOpen}>
      <div className="flex items-center gap-2 px-4 py-3">
        <CollapsibleTrigger className="flex cursor-pointer list-none items-center gap-2 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
          <Icon n="chev" className={cn('size-4 transition-transform', open && 'rotate-90')} />
          <L t={S['s.hh.t']!} as="h2" className="text-[15px] font-semibold" />
        </CollapsibleTrigger>
        <Tip k="hook_health" />
        <span className="mono ml-auto text-xs text-muted-foreground">acc hooks status</span>
      </div>
      <CollapsibleContent className="border-t">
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
            {rows.map((h) => (
              <TableRow key={`${h.tool}/${h.surface ?? ''}/${h.repo}`}>
                <TableCell>
                  <span className="flex items-center gap-1.5">
                    <ToolCell tool={h.tool} />
                    {h.surface ? <Tag>{h.surface === 'ide' ? 'IDE' : 'CLI'}</Tag> : null}
                  </span>
                </TableCell>
                <TableCell className="mono text-xs">
                  <R kind="repo">{h.repo}</R>
                </TableCell>
                <TableCell className="text-muted-foreground">{h.scope ? s(`s.hh.scope.${h.scope === 'user' ? 'user' : 'ws'}`) : '—'}</TableCell>
                <TableCell className="text-muted-foreground">{ago(h.lastSeenAt)}</TableCell>
                <TableCell className="mono text-right text-xs">{h.p95Ms === null ? '—' : `${h.p95Ms} ms`}</TableCell>
                <TableCell>
                  {h.status === 'ok' ? (
                    <StatusBadge kind="synced">
                      <Icon n="check" />
                      {s('s.hh.ok')}
                    </StatusBadge>
                  ) : h.status === 'bad' ? (
                    <StatusBadge kind="drift">
                      <Icon n="alert" />
                      {s('s.hh.bad')}
                    </StatusBadge>
                  ) : (
                    <StatusBadge kind="disabled">
                      <Icon n="minus" />
                      {s('s.hh.off')}
                    </StatusBadge>
                  )}
                </TableCell>
                <TableCell className="text-[13px] text-muted-foreground">
                  {h.todo === 'none' ? s('s.hh.none') : s(`s.hh.${h.todo}`, { t: h.tool })}
                  {h.problem ? <span className="mono ml-1 text-xs">({h.problem})</span> : null}
                </TableCell>
              </TableRow>
            ))}
            {rows.length === 0 ? (
              <TableRow>
                <TableCell className="text-center text-[13px] text-muted-foreground">
                  <L t={S['s.hh.empty']!} />
                </TableCell>
              </TableRow>
            ) : null}
          </TableBody>
        </Table>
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
      <span>{s('s.pg.of', { p: page, n: pages })}</span>
      <Button type="button" size="compact" variant="secondary" disabled={page >= pages} onClick={() => onPage(page + 1)}>
        {s('s.pg.next')}
      </Button>
    </nav>
  );
}

export function SessionsView({ data }: { data: SessionsPageData }) {
  const s = useS();
  const v = useV();
  const rich = useSRich();
  const router = useRouter();
  const { setParam, setPage, clear: clearParams } = useListNav();
  // New sessions and status changes show up without a reload while the tab is visible.
  const live = useLiveRefresh({ enabled: true, stamp: data.stamp });
  const { state, sessions, health } = data;
  const { range, repo, tool, feature, status, noRules, locked, subagents } = data.filters;
  const rows = sessions;
  const features = data.features;
  const bad = health.filter((h) => h.status === 'bad');
  const first = bad[0];
  // The filter lists the tools that are switched on. Sessions of a tool switched off later stay in the list (browse all).
  const agents = useEnabledAgents();
  const tools = useMemo(() => agents.picker(tool), [agents, tool]);

  const sel = (id: string, label: string, value: string, key: string, items: [string, string][]) => {
    const empty = items.find(([v]) => v === '');
    const options = (empty ? items.filter(([v]) => v !== '') : items).map(([v, l]) => ({ value: v, label: l }));
    return (
      <>
        <Label className="sr-only" htmlFor={id}>
          {label}
        </Label>
        <FormSelect
          id={id}
          value={value}
          allowEmpty={Boolean(empty)}
          emptyLabel={empty?.[1]}
          onValueChange={(v) => setParam(key, v || null)}
          options={options}
        />
      </>
    );
  };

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
            <div className="flex flex-wrap items-center gap-2 border-b px-4 py-3">
              <h2 id="h-list" className="mr-auto text-[15px] font-semibold">
                <L t={S['s.list']!} />
              </h2>
              {sel('f-repo', s('s.f.repo'), repo, 'repo', [['', s('s.all.repo')], ...data.repos.map((r): [string, string] => [r, r])])}
              {sel('f-tool', s('s.f.tool'), tool, 'tool', [['', s('s.all.tool')], ...tools.map((k): [string, string] => [k, toolInfo(k)[0]])])}
              {features.length || feature
                ? sel('f-feature', v('se_feature'), feature, 'feature', [
                    ['', v('se_feature_all')],
                    ...[...new Set([...features, ...(feature ? [feature] : [])])].map((f): [string, string] => [f, f]),
                  ])
                : null}
              {sel('f-status', s('s.f.status'), status, 'status', [['', s('s.all.status')], ...STATUSES.map((k): [string, string] => [k, s(`s.st.${k}`)])])}
              {sel('f-range', s('s.f.range'), String(range), 'range', [
                ['0', s('s.r.today')],
                ['7', s('s.r.7')],
                ['30', s('s.r.30')],
                ['180', s('s.r.180')],
              ])}
              <Button
                type="button"
                variant={noRules ? 'default' : 'secondary'}
                aria-pressed={noRules}
                onClick={() => setParam('norules', noRules ? null : '1')}
              >
                <Icon n="alert" />
                <L t={S['s.f.norules']!} />
              </Button>
              <Button type="button" variant={locked ? 'default' : 'secondary'} aria-pressed={locked} onClick={() => setParam('locked', locked ? null : '1')}>
                <Icon n="lock" />
                <L t={S['s.f.locked']!} />
              </Button>
              <Button
                type="button"
                variant={subagents ? 'default' : 'secondary'}
                aria-pressed={subagents}
                onClick={() => setParam('sub', subagents ? null : '1')}
              >
                <L t={S['s.f.sub']!} />
              </Button>
              <Button type="button" variant="ghost" onClick={clearParams}>
                <L t={S['s.f.clear']!} />
              </Button>
            </div>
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
                    <L t={S['s.c.start']!} />
                  </TableHead>
                  <TableHead>
                    <L t={S['s.c.dur']!} />
                  </TableHead>
                  <TableHead>
                    <L t={S['s.c.mode']!} />
                  </TableHead>
                  <TableHead className="text-right">
                    <L t={S['s.c.turns']!} />
                  </TableHead>
                  <TableHead className="text-right">
                    <L t={S['s.c.calls']!} />
                  </TableHead>
                  <TableHead className="text-right">
                    <L t={S['s.c.files']!} />
                  </TableHead>
                  <TableHead>
                    <L t={S['s.c.rules']!} />
                    <Tip k="rules_source" />
                  </TableHead>
                  <TableHead>
                    <L t={S['s.c.locked']!} />
                    <Tip k="locked_edit" />
                  </TableHead>
                  <TableHead>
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
                    <TableCell>
                      <Link
                        className="inline-flex items-center gap-1.5 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                        href={`/sessions/${encodeURIComponent(x.id)}`}
                      >
                        <ToolCell tool={x.tool} />
                      </Link>
                      {x.inferred ? (
                        <Tip k="inferred_session" className={cn(badgeVariants({ variant: 'tag', size: 'sm' }), 'ml-1.5')}>
                          {s('s.inferred')}
                        </Tip>
                      ) : null}
                      {x.imported ? (
                        <Badge variant="secondary" className="ml-1.5">
                          {s('s.imported')}
                        </Badge>
                      ) : null}
                      {x.subagent ? (
                        <Badge variant="tag" className="ml-1.5" title={x.subagent}>
                          {s('s.sub')}
                        </Badge>
                      ) : null}
                      {x.tokens !== null ? (
                        <span className="mono ml-1.5 text-xs text-muted-foreground">{s('s.tokens', { n: x.tokens.toLocaleString('en-US') })}</span>
                      ) : null}
                      {x.title ? (
                        <span className="block max-w-[32ch] truncate text-xs text-muted-foreground">
                          <R>{x.title}</R>
                        </span>
                      ) : null}
                    </TableCell>
                    <TableCell className="mono text-xs whitespace-nowrap">
                      {x.originPath && x.repo === 'unassigned' ? (
                        <span title={x.originPath}>
                          <R kind="repo">{x.originPath.split('/').filter(Boolean).pop() ?? x.originPath}</R>
                        </span>
                      ) : (
                        <R kind="repo">{x.repo}</R>
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-muted-foreground">
                      <DayClock iso={x.startedAt} d={x.startD} />
                      {x.startD !== x.d ? (
                        <span className="block text-xs">
                          {s('s.last')} <DayClock iso={x.lastEventAt} d={x.d} />
                        </span>
                      ) : null}
                    </TableCell>
                    <TableCell className="mono text-xs">
                      {fmtDur(x.durationMs)}
                      {x.status === 'running' ? '…' : ''}
                    </TableCell>
                    <TableCell className="mono text-xs whitespace-nowrap text-muted-foreground">
                      {[x.mode, x.model].filter(Boolean).join(' · ') || '—'}
                    </TableCell>
                    <TableCell className="mono text-right text-xs">{x.turns}</TableCell>
                    <TableCell className="mono text-right text-xs">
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
                    <TableCell className="mono text-right text-xs">{x.files}</TableCell>
                    <TableCell>
                      <RulesChip source={x.rules} />
                    </TableCell>
                    <TableCell>
                      {x.locked ? (
                        <StatusBadge kind="error" tip="locked_edit">
                          <Icon n="lock" />
                          {s('s.lockedn', { n: x.locked })}
                        </StatusBadge>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell>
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
            <div className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-2 text-xs text-muted-foreground">
              <span>{s('s.show', { a: rows.length, b: data.total })}</span>
              <Pager page={data.page} total={data.total} pageSize={data.pageSize} onPage={setPage} />
              <L t={S['s.foot']!} />
            </div>
          </Card>
        </div>
      ) : null}

      {state !== 'nohooks' ? <HealthTable rows={health} nowMs={data.nowMs} /> : null}
    </div>
  );
}
