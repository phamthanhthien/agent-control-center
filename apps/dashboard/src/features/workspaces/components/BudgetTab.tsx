import { GatewayPanel } from './GatewayPanel';
import { ErrorState } from '@/components/common/ErrorState';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { Card } from '@/components/ui/card';
import { Tag } from '@/components/ui/tag';
import { Spark } from '@/features/budget/components/Spark';
import { levelOf, nf, trendChange, type Level } from '@/features/budget/lib/budget';
import { useI18n } from '@/hooks/useI18n';
import { toolInfo } from '@/lib/agents';
import { ApiError } from '@/services/api/client';
import { useBudgetThresholdsQuery } from '@/services/queries/budget/useBudgetThresholdsQuery';
import { useBudgetTrendQuery } from '@/services/queries/budget/useBudgetTrendQuery';

function LevelTag({ level }: { level: Level }) {
  const { t } = useI18n();
  if (level === 'ok') return null;
  return (
    <Tag className={level === 'over' ? 'text-error' : 'text-drift'} data-level={level}>
      {t(level === 'over' ? 'b.level.over' : 'b.level.warn')}
    </Tag>
  );
}

/**
 * Context budget of one workspace: per agent, the last total the snapshots recorded against the limit and the
 * 30-day line. Computing a new budget writes snapshots, so it stays with `acc budget` until the server has write routes.
 */
export function BudgetTab({ id }: { id: string }) {
  const { t } = useI18n();
  const trend = useBudgetTrendQuery(id);
  const limits = useBudgetThresholdsQuery();
  if (trend.isPending || limits.isPending) return <PageSkeleton cards={0} rows={3} />;
  const noDatabase = trend.isError && trend.error instanceof ApiError && trend.error.code === 'unavailable';
  if (trend.isError && !noDatabase) return <ErrorState error={trend.error} onRetry={() => void trend.refetch()} />;
  const agents = Object.entries(trend.data?.trend ?? {}).filter(([, points]) => points.length > 0);
  if (agents.length === 0)
    return (
      <Card size="flat" className="px-4 py-10 text-center text-[13px] text-muted-foreground">
        <GatewayPanel id={id} budget />
        {t('b.none')}
      </Card>
    );
  const total = limits.data?.total ?? 0;
  return (
    <>
      <GatewayPanel id={id} budget />
      <p className="max-w-3xl text-xs text-muted-foreground">{t('b.hint')}</p>
      <Card size="flat" className="mt-4 divide-y">
        {agents.map(([agent, points]) => {
          const last = trendChange(points)?.last ?? points.at(-1);
          const level = last ? levelOf(last.total, total) : 'ok';
          return (
            <div key={agent} className="flex flex-wrap items-center gap-4 px-4 py-3" data-agent={agent} data-level={level}>
              <span className="w-32 text-[13px] font-medium">{toolInfo(agent)[0]}</span>
              <span className="mono text-[13px] tabular-nums">
                {nf(last?.total ?? 0)}
                {total > 0 ? <span className="text-muted-foreground"> {t('b.of', { limit: nf(total) })}</span> : null}
              </span>
              <LevelTag level={level} />
              <span className="ml-auto">
                <Spark points={points} />
              </span>
            </div>
          );
        })}
      </Card>
    </>
  );
}
