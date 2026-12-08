'use client';

import { useRouter } from 'next/navigation';
import { useMemo, useState, useTransition } from 'react';
import type { BudgetChange, BudgetItemReport } from '@acc/cli';
import { Button } from '@acc/ui/components/button';
import { Card } from '@acc/ui/components/card';
import { Tag } from '@acc/ui/components/tag';
import { Icon } from '@/components/common/icon';
import { Segmented } from '@/components/common/segmented';
import { Ago } from '@/components/common/repo-common';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/common/data-table';
import { agentLabel } from '@/lib/agents';
import { recomputeBudgetAction } from '@/features/budget/server/actions';
import type { RepoBudgetData } from '@/features/budget/server/budget';
import { AgentBars } from './budget-bars';
import { ChangeDialog } from './budget-change';
import { nf, useBt } from './budget-parts';

const KIND_KEY = {
  rule: 'b.kind.rule',
  skill: 'b.kind.skill',
  'mcp-tools': 'b.kind.mcp-tools',
  'mcp-server': 'b.kind.mcp-server',
  memory: 'b.kind.memory',
  profile: 'b.kind.profile',
  handoff: 'b.kind.handoff',
} as const;

/** Repo page › Context budget: what ACC puts in each agent's context here, the heaviest items, and the moves that shrink it. */
export function RepoBudgetTab({ data, nowMs }: { data: RepoBudgetData; nowMs: number }) {
  const t = useBt();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [recomputeError, setRecomputeError] = useState<string | null>(null);
  const [change, setChange] = useState<BudgetChange | null>(null);
  const { report } = data;
  const recompute = () =>
    start(async () => {
      const res = await recomputeBudgetAction(data.workspaceId);
      setRecomputeError(res.ok ? null : res.message);
      router.refresh();
    });

  return (
    <div data-page="repo-budget">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-3xl min-w-0">
          <h2 className="text-[15px] font-semibold">{t('b.title')}</h2>
          <p className="mt-1 text-xs text-muted-foreground">{t('b.hint')}</p>
          {report?.projectOnly.on ? (
            <p className="mt-1 flex items-center gap-1.5 text-xs" data-testid="budget-project-only">
              <Tag>project-only</Tag>
              {t('b.projectonly')}
            </p>
          ) : null}
        </div>
        <div className="flex items-center gap-3">
          {report ? (
            <span className="text-xs text-muted-foreground">
              {t('b.computed', { ago: '' })}
              <Ago iso={report.computedAt} nowMs={nowMs} />
            </span>
          ) : null}
          <Button type="button" variant="secondary" size="sm" disabled={pending} onClick={recompute}>
            <Icon n={pending ? 'loader' : 'refresh'} className={pending ? 'animate-spin' : ''} />
            {pending ? t('b.recomputing') : t('b.recompute')}
          </Button>
        </div>
      </div>

      {data.error || recomputeError ? (
        <p role="alert" className="mt-4 text-xs text-error">
          {t('b.error', { message: data.error ?? recomputeError ?? '' })}
        </p>
      ) : null}

      {report ? (
        report.agents.length === 0 ? (
          <p className="mt-6 text-sm text-muted-foreground">{t('b.none')}</p>
        ) : (
          <>
            <Warnings report={report} />
            <AgentBars report={report} trend={data.trend} />
            <Heaviest data={data} nowMs={nowMs} onChange={setChange} />
            <OnDemand report={report} onChange={setChange} />
          </>
        )
      ) : null}
      <ChangeDialog workspaceId={data.workspaceId} change={change} onClose={() => setChange(null)} />
    </div>
  );
}

function Warnings({ report }: { report: NonNullable<RepoBudgetData['report']> }) {
  const t = useBt();
  const rows = report.agents.flatMap((agent) => agent.warnings.map((warning) => ({ agent: agent.agentId, warning })));
  if (rows.length === 0) return null;
  return (
    <Card size="flat" className="mt-4 p-4" role="region" aria-label={t('b.warn.title')} data-testid="budget-warnings">
      <h3 className="flex items-center gap-2 text-[13px] font-semibold">
        <Icon n="alert" className="text-drift" />
        {t('b.warn.title')}
      </h3>
      <ul className="mt-2 space-y-1 text-[13px]">
        {rows.map(({ agent, warning }) => (
          <li key={`${agent}:${warning.code}:${warning.bundle ?? ''}`} data-code={warning.code}>
            <span className="font-medium">{agentLabel(agent)}</span>{' '}
            {warning.code === 'bundle'
              ? t('b.warn.bundle', { bundle: warning.bundle, count: warning.count, limit: warning.limit })
              : t(`b.warn.${warning.code}` as const, { tokens: nf(warning.tokens), limit: nf(warning.limit) })}
          </li>
        ))}
      </ul>
    </Card>
  );
}

function Heaviest({ data, nowMs, onChange }: { data: RepoBudgetData; nowMs: number; onChange: (change: BudgetChange) => void }) {
  const t = useBt();
  const report = data.report;
  const agents = report?.agents ?? [];
  const [agentId, setAgentId] = useState(agents[0]?.agentId ?? '');
  const [filter, setFilter] = useState<'all' | 'never'>('all');
  const agent = agents.find((entry) => entry.agentId === agentId) ?? agents[0];
  const items = useMemo(() => {
    const all = agent?.items ?? [];
    return (filter === 'never' ? all.filter((item) => item.neverUsed) : all).slice(0, 10);
  }, [agent, filter]);
  if (!report || !agent) return null;
  return (
    <section className="mt-6" aria-labelledby="budget-heavy">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 id="budget-heavy" className="text-[15px] font-semibold">
          {t('b.heavy')}
        </h3>
        <div className="flex flex-wrap items-center gap-3">
          {agents.length > 1 ? (
            <Segmented
              value={agent.agentId}
              onValueChange={setAgentId}
              aria-label={t('b.heavy')}
              options={agents.map((entry) => ({ value: entry.agentId, label: agentLabel(entry.agentId) }))}
            />
          ) : null}
          <Segmented
            value={filter}
            onValueChange={(value) => setFilter(value === 'never' ? 'never' : 'all')}
            aria-label={t('b.filter.never')}
            options={[
              { value: 'all', label: t('b.filter.all') },
              { value: 'never', label: t('b.filter.never') },
            ]}
          />
        </div>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">{t('b.heavy.hint')}</p>
      {filter === 'never' ? (
        <p className="mt-1 text-xs text-muted-foreground">
          {report.hasCalls ? t('b.filter.never.hint', { days: report.neverUsedDays }) : t('b.filter.never.nocalls')}
        </p>
      ) : null}
      <Card size="flat" className="mt-3 overflow-hidden">
        {items.length === 0 ? (
          <p className="p-5 text-center text-sm text-muted-foreground">{filter === 'never' ? t('b.empty.never') : t('b.empty.items')}</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('b.col.name')}</TableHead>
                <TableHead>{t('b.col.kind')}</TableHead>
                <TableHead className="text-right">{t('b.col.tokens')}</TableHead>
                <TableHead>{t('b.col.used')}</TableHead>
                <TableHead className="text-right">{t('b.col.actions')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((item) => (
                <ItemRow key={`${item.part}:${item.kind}:${item.id}`} item={item} nowMs={nowMs} onChange={onChange} />
              ))}
            </TableBody>
          </Table>
        )}
      </Card>
    </section>
  );
}

function ItemRow({ item, nowMs, onChange }: { item: BudgetItemReport; nowMs: number; onChange: (change: BudgetChange) => void }) {
  const t = useBt();
  const tracked = item.kind === 'rule' || item.kind === 'skill';
  const kind = item.kind === 'rule' || item.kind === 'skill' ? item.kind : null;
  return (
    <TableRow data-item={item.id}>
      <TableCell className="min-w-0">
        <span className="mono text-[13px]">{item.name}</span>
        {item.bundle && item.bundle !== 'registry' ? <span className="ml-2 text-xs text-muted-foreground">{item.bundle}</span> : null}
        {item.estimated ? <Tag className="ml-2">{t('b.estimate')}</Tag> : null}
      </TableCell>
      <TableCell>
        <Tag>{t(KIND_KEY[item.kind])}</Tag>
      </TableCell>
      <TableCell className="mono text-right tabular-nums">{nf(item.tokens)}</TableCell>
      <TableCell className="text-muted-foreground">
        {!tracked ? '—' : item.lastUsedAt ? <Ago iso={item.lastUsedAt} nowMs={nowMs} /> : item.neverUsed ? t('b.never') : t('b.unknown')}
      </TableCell>
      <TableCell className="text-right">
        {item.movable && kind ? (
          <span className="inline-flex flex-wrap justify-end gap-1.5">
            <Button type="button" variant="secondary" size="compact" onClick={() => onChange({ action: 'on-demand', kind, id: item.id })}>
              {t('b.act.ondemand')}
            </Button>
            <Button type="button" variant="ghost" size="compact" onClick={() => onChange({ action: 'disable', kind, id: item.id })}>
              {t('b.act.disable')}
            </Button>
          </span>
        ) : null}
      </TableCell>
    </TableRow>
  );
}

function OnDemand({ report, onChange }: { report: NonNullable<RepoBudgetData['report']>; onChange: (change: BudgetChange) => void }) {
  const t = useBt();
  if (report.onDemand.length === 0) return null;
  return (
    <section className="mt-6" aria-labelledby="budget-ondemand">
      <h3 id="budget-ondemand" className="text-[15px] font-semibold">
        {t('b.ondemand.title')}
      </h3>
      <p className="mt-1 text-xs text-muted-foreground">{t('b.ondemand.hint')}</p>
      <Card size="flat" className="mt-3 divide-y">
        {report.onDemand.map((entry) => (
          <div key={`${entry.kind}:${entry.id}`} className="flex items-center gap-3 px-4 py-2.5">
            <Tag>{t(KIND_KEY[entry.kind])}</Tag>
            <span className="mono min-w-0 flex-1 truncate text-[13px]">{entry.id}</span>
            <Button type="button" variant="secondary" size="compact" onClick={() => onChange({ action: 'restore', kind: entry.kind, id: entry.id })}>
              {t('b.act.restore')}
            </Button>
          </div>
        ))}
      </Card>
    </section>
  );
}
