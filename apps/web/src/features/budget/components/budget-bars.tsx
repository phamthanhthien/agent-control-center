'use client';

import type { BudgetPart } from '@acc/core';
import { Card } from '@acc/ui/components/card';
import { agentLabel } from '@/lib/agents';
import type { AgentReport, BudgetReport } from '@acc/cli';
import type { TrendPoint } from '@/features/budget/server/budget';
import { LevelTag, PART_COLOR, PART_ORDER, nf, useBt } from './budget-parts';

const PART_KEY = { rules: 'b.part.rules', skills: 'b.part.skills', mcp: 'b.part.mcp', memory: 'b.part.memory', handoff: 'b.part.handoff' } as const;
const LIMITED: Partial<Record<BudgetPart, 'rules' | 'skills'>> = { rules: 'rules', skills: 'skills' };

/** One bar per enabled adapter, split by part. A part's tokens are in its title (hover) and in the legend under the bar. */
export function AgentBars({ report, trend }: { report: BudgetReport; trend: Record<string, TrendPoint[]> }) {
  const t = useBt();
  const limit = report.thresholds.total;
  const scale = Math.max(1, limit, ...report.agents.map((agent) => agent.total));
  return (
    <ul className="mt-4 grid gap-3" aria-label={t('b.title')}>
      {report.agents.map((agent) => (
        <li key={agent.agentId}>
          <Card size="flat" className="p-4" data-agent={agent.agentId}>
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h3 className="text-[13px] font-semibold">{agentLabel(agent.agentId)}</h3>
              <span className="mono text-lg font-semibold tabular-nums">{nf(agent.total)}</span>
              <span className="text-xs text-muted-foreground">{limit > 0 ? t('b.of', { limit: nf(limit) }) : ''}</span>
              <LevelTag level={agent.levels.total} />
              <Spark points={trend[agent.agentId] ?? []} />
            </div>
            <Bar agent={agent} scale={scale} limit={limit} />
            <PartLegend agent={agent} report={report} />
          </Card>
        </li>
      ))}
    </ul>
  );
}

function Bar({ agent, scale, limit }: { agent: AgentReport; scale: number; limit: number }) {
  const t = useBt();
  return (
    <div
      className="relative mt-3 flex h-3 w-full overflow-hidden rounded-full bg-muted"
      role="img"
      aria-label={`${agentLabel(agent.agentId)}: ${PART_ORDER.map((part) => `${t(PART_KEY[part])} ${nf(agent.parts[part])}`).join(', ')}`}
    >
      {PART_ORDER.filter((part) => agent.parts[part] > 0).map((part) => (
        <span
          key={part}
          className={`${PART_COLOR[part]} h-full`}
          style={{ width: `${(agent.parts[part] / scale) * 100}%` }}
          title={`${t(PART_KEY[part])}: ${t('b.tokens', { n: nf(agent.parts[part]) })}`}
        />
      ))}
      {limit > 0 ? (
        <span
          className="absolute inset-y-0 w-px bg-foreground/60"
          style={{ left: `${(limit / scale) * 100}%` }}
          aria-hidden="true"
          title={`${t('b.total')}: ${nf(limit)}`}
        />
      ) : null}
    </div>
  );
}

function PartLegend({ agent, report }: { agent: AgentReport; report: BudgetReport }) {
  const t = useBt();
  return (
    <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-5">
      {PART_ORDER.map((part) => {
        const key = LIMITED[part];
        const level = key ? agent.levels[key] : 'ok';
        return (
          <div key={part} className="min-w-0" data-part={part} data-level={level}>
            <dt className="flex items-center gap-1.5 text-muted-foreground">
              <span className={`${PART_COLOR[part]} inline-block size-2 shrink-0 rounded-sm`} aria-hidden="true" />
              <span className="truncate">{t(PART_KEY[part])}</span>
            </dt>
            <dd className="mono tabular-nums">
              {nf(agent.parts[part])}
              {key && report.thresholds[key] > 0 ? <span className="text-muted-foreground"> / {nf(report.thresholds[key])}</span> : null}
              {level !== 'ok' ? (
                <span className={level === 'over' ? 'text-error' : 'text-drift'}> · {t(level === 'over' ? 'b.level.over' : 'b.level.warn')}</span>
              ) : null}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

/** Daily totals of the last 30 days as a tiny line. Nothing until there are two days. */
function Spark({ points }: { points: TrendPoint[] }) {
  const t = useBt();
  if (points.length < 2) return null;
  const max = Math.max(...points.map((point) => point.total), 1);
  const min = Math.min(...points.map((point) => point.total));
  const span = Math.max(max - min, 1);
  const coords = points.map((point, index) => `${(index / (points.length - 1)) * 80},${14 - ((point.total - min) / span) * 12 - 1}`).join(' ');
  const first = points[0];
  const last = points[points.length - 1];
  return (
    <svg
      viewBox="0 0 80 14"
      className="ml-auto h-4 w-20 text-primary"
      role="img"
      aria-label={`${t('b.trend')}: ${nf(first?.total ?? 0)} → ${nf(last?.total ?? 0)}`}
    >
      <title>{`${t('b.trend')}: ${first?.day} ${nf(first?.total ?? 0)} → ${last?.day} ${nf(last?.total ?? 0)}`}</title>
      <polyline points={coords} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}
