'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import type { UsageGroup, UsageInsights } from '@acc/db';
import { Button } from '@acc/ui/components/button';
import { Card } from '@acc/ui/components/card';
import { Input } from '@acc/ui/components/input';
import { Label } from '@acc/ui/components/label';
import { EmptyState } from '@/components/common/empty-state';
import { Icon } from '@/components/common/icon';
import { R } from '@/components/common/redact';
import { Segmented } from '@/components/common/segmented';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/common/data-table';
import { ToolCell, fmtDur } from '@/components/common/sessions-common';
import { useEnabledAgents } from '@/components/layout/enabled-agents';
import { I } from '@/lib/i18n/insights';
import { L, HintLine } from '@/lib/i18n/use-i18n';
import { useLocalSetting } from '@/lib/local-setting';
import type { InsightsPageData } from '@/lib/server/usage';
import { PRESETS, USAGE_BUDGET_KEY, formatCost, formatTokens, usageRangeQuery, type UsageRangeChoice } from '@/lib/usage-range';
import { useI } from '@/features/insights/lib/use-i';

type CsvKind = 'agent' | 'repo' | 'day' | 'tool' | 'slow' | 'file';

function NotReported() {
  const i = useI();
  return (
    <span className="text-muted-foreground italic" title={i('i.nr.tip')}>
      {i('i.nr')}
    </span>
  );
}

/** A token total, or "not reported" when the tool sent none. Never a zero in its place. */
function Tokens({ value }: { value: number | null }) {
  const text = formatTokens(value);
  return text === null ? <NotReported /> : <span className="mono">{text}</span>;
}

const percent = (rate: number | null): string => (rate === null ? '—' : `${(rate * 100).toFixed(rate > 0 && rate < 0.001 ? 2 : 1)}%`);

function csvHref(kind: CsvKind, range: UsageRangeChoice): string {
  const query = usageRangeQuery(range);
  return `/api/insights/csv?by=${kind}${query ? `&${query}` : ''}`;
}

function Section({
  id,
  title,
  hint,
  csv,
  range,
  children,
}: {
  id: string;
  title: string;
  hint?: ReactNode;
  csv?: CsvKind;
  range: UsageRangeChoice;
  children: ReactNode;
}) {
  const i = useI();
  return (
    <Card size="flat" render={<section aria-labelledby={`ins-${id}`} />}>
      <div className="flex flex-wrap items-center gap-2 px-4 py-3">
        <h2 id={`ins-${id}`} className="text-[15px] font-semibold">
          {title}
        </h2>
        {hint ? <span className="text-xs text-muted-foreground">{hint}</span> : null}
        {csv ? (
          <Button
            variant="secondary"
            size="compact"
            className="ml-auto"
            render={<a href={csvHref(csv, range)} download aria-label={i('i.csv.label', { t: title })} />}
            nativeButton={false}
          >
            <Icon n="download" />
            {i('i.csv')}
          </Button>
        ) : null}
      </div>
      <div className="border-t">{children}</div>
    </Card>
  );
}

function Empty() {
  const i = useI();
  return <p className="px-4 py-6 text-center text-[13px] text-muted-foreground">{i('i.none')}</p>;
}

function Kpi({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <Card size="flat" className="p-4">
      <p className="lbl">{label}</p>
      <p className="mono mt-1 text-2xl font-semibold">{value}</p>
      <p className="mt-0.5 min-h-4 text-xs text-muted-foreground">{sub}</p>
    </Card>
  );
}

function Kpis({ totals }: { totals: UsageInsights['totals'] }) {
  const i = useI();
  const tokens = formatTokens(totals.tokens);
  return (
    <div className={`grid gap-3 sm:grid-cols-2 ${totals.cost ? 'xl:grid-cols-6' : 'xl:grid-cols-5'}`} aria-label="Summary">
      <Kpi label={i('i.k.sessions')} value={totals.sessions} />
      <Kpi label={i('i.k.turns')} value={totals.turns} />
      <Kpi label={i('i.k.tools')} value={totals.toolCalls} sub={totals.failureRate === null ? undefined : i('i.k.fail', { x: percent(totals.failureRate) })} />
      <Kpi label={i('i.k.edits')} value={totals.edits} />
      {totals.cost ? <Kpi label={i('i.k.cost')} value={<span className="text-xl">{formatCost(totals.cost)}</span>} sub={i('i.k.cost.sub')} /> : null}
      <Kpi
        label={i('i.k.tokens')}
        value={tokens ?? <span className="text-base font-medium text-muted-foreground italic">{i('i.nr')}</span>}
        sub={
          tokens === null
            ? i('i.k.tokens.none')
            : i('i.k.tokens.sub', {
                i: formatTokens(totals.inputTokens) ?? '—',
                o: formatTokens(totals.outputTokens) ?? '—',
                c: formatTokens(totals.cachedTokens) ?? '—',
              })
        }
      />
    </div>
  );
}

function RangeBar({ range }: { range: UsageRangeChoice }) {
  const i = useI();
  const router = useRouter();
  const pathname = usePathname();
  const [from, setFrom] = useState(range.from);
  const [to, setTo] = useState(range.to);
  const [bad, setBad] = useState(false);
  const go = (query: string) => router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  const options = PRESETS.map((kind) => ({ value: kind, label: i(`i.r.${kind}`) }));
  const apply = () => {
    if (!from || !to) return setBad(true);
    setBad(false);
    go(usageRangeQuery({ preset: 'custom', from, to }));
  };
  return (
    <div className="flex flex-wrap items-end gap-3">
      <Segmented
        aria-label={i('i.range')}
        value={range.preset === 'custom' ? '' : range.preset}
        onValueChange={(value) => go(usageRangeQuery({ preset: value as UsageRangeChoice['preset'], from: '', to: '' }))}
        options={options}
      />
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          apply();
        }}
      >
        <div className="grid gap-1">
          <Label htmlFor="ins-from" className="text-xs text-muted-foreground">
            {i('i.r.from')}
          </Label>
          <Input id="ins-from" type="date" className="w-40" value={from} max={to || undefined} onChange={(event) => setFrom(event.target.value)} />
        </div>
        <div className="grid gap-1">
          <Label htmlFor="ins-to" className="text-xs text-muted-foreground">
            {i('i.r.to')}
          </Label>
          <Input id="ins-to" type="date" className="w-40" value={to} min={from || undefined} onChange={(event) => setTo(event.target.value)} />
        </div>
        <Button type="submit" variant="secondary">
          {i('i.r.apply')}
        </Button>
        {bad ? (
          <span role="alert" className="text-xs text-destructive">
            {i('i.r.bad')}
          </span>
        ) : null}
      </form>
    </div>
  );
}

function DayBars({ days }: { days: UsageGroup[] }) {
  const i = useI();
  const max = Math.max(1, ...days.map((day) => day.turns));
  return (
    <div className="px-4 pt-4 pb-2">
      <div className="flex h-24 items-end gap-0.5" aria-hidden>
        {days.map((day) => {
          const tokens = formatTokens(day.tokens);
          return (
            <div
              key={day.key}
              className="flex h-full min-w-0 flex-1 items-end"
              title={`${day.key} · ${day.turns} ${i('i.c.turns').toLowerCase()} · ${i('i.c.tokens').toLowerCase()}: ${tokens ?? i('i.nr')}`}
            >
              <div className="w-full rounded-t-sm bg-primary/80" style={{ height: `${Math.max(day.turns > 0 ? 4 : 0, (day.turns / max) * 100)}%` }} />
            </div>
          );
        })}
      </div>
      <div className="mono mt-1 flex justify-between text-[11px] text-muted-foreground" aria-hidden>
        <span>{days[0]?.key}</span>
        <span>{days[days.length - 1]?.key}</span>
      </div>
    </div>
  );
}

type KeyCell = (row: UsageGroup) => ReactNode;

function GroupTable({ rows, label, cell }: { rows: UsageGroup[]; label: string; cell: KeyCell }) {
  const i = useI();
  if (rows.length === 0) return <Empty />;
  const showCost = rows.some((row) => row.cost !== null);
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{label}</TableHead>
          <TableHead className="text-right">{i('i.c.sessions')}</TableHead>
          <TableHead className="text-right">{i('i.c.turns')}</TableHead>
          <TableHead className="text-right">{i('i.c.calls')}</TableHead>
          <TableHead className="text-right">{i('i.c.fail')}</TableHead>
          <TableHead className="text-right">{i('i.c.edits')}</TableHead>
          <TableHead className="text-right">{i('i.c.tokens')}</TableHead>
          {showCost ? <TableHead className="text-right">{i('i.c.cost')}</TableHead> : null}
          <TableHead className="text-right">{i('i.c.peak')}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => (
          <TableRow key={row.key}>
            <TableCell>{cell(row)}</TableCell>
            <TableCell className="mono text-right">{row.sessions}</TableCell>
            <TableCell className="mono text-right">{row.turns}</TableCell>
            <TableCell className="mono text-right">{row.toolCalls}</TableCell>
            <TableCell className="mono text-right">{percent(row.failureRate)}</TableCell>
            <TableCell className="mono text-right">{row.edits}</TableCell>
            <TableCell className="text-right">
              <Tokens value={row.tokens} />
            </TableCell>
            {showCost ? <TableCell className="mono text-right">{row.cost ? formatCost(row.cost) : '—'}</TableCell> : null}
            <TableCell className="mono text-right">{row.peakContextPct === null ? '—' : `${row.peakContextPct}%`}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function MultiAgent({ data }: { data: UsageInsights['multiAgent'] }) {
  const i = useI();
  const agents = useEnabledAgents();
  if (!data.attributed) return <p className="px-4 py-4 text-[13px] text-muted-foreground">{i('i.multi.pending')}</p>;
  if (data.shares.length === 0) return <p className="px-4 py-4 text-[13px] text-muted-foreground">{i('i.multi.none')}</p>;
  return (
    <div className="space-y-3 px-4 py-4">
      <p className="text-xs text-muted-foreground">{i('i.multi.sessions', { n: data.sessions })}</p>
      <ul className="space-y-2">
        {data.shares.map((share) => (
          <li key={share.agent} className="grid gap-1">
            <div className="flex items-baseline justify-between text-[13px]">
              <span className={agents.has(share.agent) ? '' : 'text-muted-foreground'}>
                <ToolCell tool={share.agent} />
              </span>
              <span className="mono text-xs text-muted-foreground">
                {share.turns} · {percent(share.share)}
              </span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
              <div className="h-full rounded-full bg-primary" style={{ width: `${Math.round(share.share * 100)}%` }} />
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Budget() {
  const i = useI();
  const [stored, setStored] = useLocalSetting(USAGE_BUDGET_KEY, '');
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? stored;
  const save = (value: string) => {
    const n = Math.floor(Number(value));
    setStored(Number.isFinite(n) && n > 0 ? String(n) : '');
    setDraft(null);
  };
  return (
    <Card size="flat" className="space-y-2 p-4">
      <h2 className="text-[15px] font-semibold">{i('i.budget')}</h2>
      <p className="text-xs text-muted-foreground">{i('i.budget.hint')}</p>
      <div className="flex flex-wrap items-end gap-2">
        <div className="grid gap-1">
          <Label htmlFor="ins-budget" className="text-xs text-muted-foreground">
            {i('i.budget.input')}
          </Label>
          <Input
            id="ins-budget"
            type="number"
            min={1}
            step={1000}
            inputMode="numeric"
            className="w-44"
            value={shown}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={(event) => save(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') save(event.currentTarget.value);
            }}
          />
        </div>
        {stored ? (
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              setStored('');
              setDraft(null);
            }}
          >
            {i('i.budget.clear')}
          </Button>
        ) : null}
      </div>
    </Card>
  );
}

export function InsightsView({ data }: { data: InsightsPageData }) {
  const i = useI();
  const router = useRouter();
  const agents = useEnabledAgents();
  const { range, insights, state } = data;

  return (
    <div data-page="insights" className="mx-auto max-w-[1440px] space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">
            <L t={I['i.title']!} />
          </h1>
          <HintLine t={I['i.sub']!} className="max-w-3xl text-[13px] text-muted-foreground" />
        </div>
        <Button variant="secondary" type="button" onClick={() => router.refresh()}>
          <Icon n="refresh" />
          {i('i.refresh')}
        </Button>
      </div>

      <RangeBar key={`${range.from}/${range.to}`} range={range} />

      {state === 'empty' || !insights ? (
        <EmptyState icon="activity" tone="bg-muted text-muted-foreground" title={i('i.empty.t')} text={<L t={I['i.empty.d']!} />} />
      ) : (
        <>
          <Kpis totals={insights.totals} />

          <Section id="byday" title={i('i.byday')} hint={i('i.byday.hint')} csv="day" range={range}>
            <DayBars days={insights.byDay} />
            <GroupTable
              rows={insights.byDay.filter((day) => day.sessions > 0 || day.tokens !== null)}
              label={i('i.c.day')}
              cell={(row) => <span className="mono">{row.key}</span>}
            />
          </Section>

          <div className="grid gap-4 xl:grid-cols-2">
            <Section id="byagent" title={i('i.byagent')} hint={i('i.byagent.hint')} csv="agent" range={range}>
              <GroupTable rows={agents.only(insights.byAgent, (row) => row.key)} label={i('i.c.agent')} cell={(row) => <ToolCell tool={row.key} />} />
            </Section>
            <Section id="byrepo" title={i('i.byrepo')} csv="repo" range={range}>
              <GroupTable
                rows={insights.byRepo}
                label={i('i.c.repo')}
                cell={(row) => (
                  <span className="mono text-xs">
                    <R kind="repo">{row.key}</R>
                  </span>
                )}
              />
            </Section>
          </div>

          <div className="grid gap-4 xl:grid-cols-2">
            <Section id="tools" title={i('i.tools')} csv="tool" range={range}>
              {insights.topTools.length === 0 ? (
                <Empty />
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{i('i.c.tool')}</TableHead>
                      <TableHead className="text-right">{i('i.c.calls')}</TableHead>
                      <TableHead className="text-right">{i('i.c.failures')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {insights.topTools.map((row) => (
                      <TableRow key={row.tool}>
                        <TableCell className="mono text-xs">{row.tool}</TableCell>
                        <TableCell className="mono text-right">{row.calls}</TableCell>
                        <TableCell className="mono text-right">{row.failures}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </Section>
            <Section id="slow" title={i('i.slow')} hint={i('i.slow.hint')} csv="slow" range={range}>
              {insights.slowTools.length === 0 ? (
                <Empty />
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{i('i.c.tool')}</TableHead>
                      <TableHead className="text-right">{i('i.c.avg')}</TableHead>
                      <TableHead className="text-right">{i('i.c.max')}</TableHead>
                      <TableHead className="text-right">{i('i.c.timed')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {insights.slowTools.map((row) => (
                      <TableRow key={row.tool}>
                        <TableCell className="mono text-xs">{row.tool}</TableCell>
                        <TableCell className="mono text-right">{fmtMs(row.avgMs)}</TableCell>
                        <TableCell className="mono text-right">{fmtMs(row.maxMs)}</TableCell>
                        <TableCell className="mono text-right">{row.timed}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </Section>
          </div>

          <div className="grid gap-4 xl:grid-cols-2">
            <Section id="files" title={i('i.files')} csv="file" range={range}>
              {insights.topFiles.length === 0 ? (
                <Empty />
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{i('i.c.path')}</TableHead>
                      <TableHead>{i('i.c.repo')}</TableHead>
                      <TableHead className="text-right">{i('i.c.edits')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {insights.topFiles.map((row) => (
                      <TableRow key={`${row.repo}/${row.path}`}>
                        <TableCell className="mono max-w-[28rem] truncate text-xs" title={row.path}>
                          {row.path}
                        </TableCell>
                        <TableCell className="mono text-xs">
                          <R kind="repo">{row.repo}</R>
                        </TableCell>
                        <TableCell className="mono text-right">{row.edits}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </Section>
            <Section id="multi" title={i('i.multi')} range={range}>
              <MultiAgent data={insights.multiAgent} />
            </Section>
          </div>
        </>
      )}

      <Budget />
    </div>
  );
}

function fmtMs(ms: number): string {
  return ms < 1000 ? `${ms} ms` : fmtDur(ms);
}
