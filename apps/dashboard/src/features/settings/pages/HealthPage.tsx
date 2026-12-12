import { Ago } from '@/components/common/Ago';
import { ErrorState } from '@/components/common/ErrorState';
import { Icon } from '@/components/common/Icon';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { R } from '@/components/common/Redact';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useI18n } from '@/hooks/useI18n';
import { DOT } from '@/lib/glyphs';
import { useHealthReportQuery } from '@/services/queries/health/useHealthReportQuery';
import { useShellQuery } from '@/services/queries/shell/useShellQuery';
import { SettingsHeader } from '../components/SettingsHeader';

const MARK = {
  ok: { icon: 'check', cls: 'text-synced', label: 'v.he_level_ok' },
  warn: { icon: 'alert', cls: 'text-drift', label: 'v.he_level_warn' },
  fail: { icon: 'x', cls: 'text-error', label: 'v.he_level_fail' },
} as const;

/** Settings > Health: the checks of `acc doctor` and four counters. Running again reads the report again. */
export function HealthPage() {
  const { t } = useI18n();
  const query = useHealthReportQuery();
  const shell = useShellQuery();
  if (query.isPending) return <PageSkeleton cards={4} rows={4} />;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  const health = query.data;
  const bad = health.counts.warn + health.counts.fail;
  const machine = shell.data?.machines.find((m) => m.current)?.id ?? shell.data?.machines[0]?.id ?? '\u2014';
  return (
    <div data-page="health" className="max-w-4xl">
      <SettingsHeader title={t('v.he_title')} sub={t('v.he_sub')} />

      <Card size="flat" className="mt-6 flex items-center gap-4 p-5">
        <span className={`grid size-10 place-items-center rounded-full ${bad ? 'bg-error/15 text-error' : 'bg-synced/15 text-synced'}`}>
          <Icon n={bad ? 'alert' : 'check'} />
        </span>
        <div className="flex-1">
          <p className="font-medium">{bad === 0 ? t('v.he_ok') : bad === 1 ? t('v.he_warn_one') : t('v.he_warn_n', { n: bad })}</p>
          <p className="text-[13px] text-muted-foreground">
            <span className="mono">
              <R kind="machine">{machine}</R>
            </span>{' '}
            {DOT} {t('v.he_ran', { ago: '' }).trim()} <Ago iso={health.ranAt} nowMs={query.dataUpdatedAt} />
          </p>
        </div>
        <Button type="button" variant="secondary" title="acc doctor" disabled={query.isFetching} onClick={() => void query.refetch()}>
          <Icon n="refresh" className={query.isFetching ? 'animate-spin' : ''} />
          {t('v.he_run')}
        </Button>
      </Card>

      <div className="mt-4 grid grid-cols-2 gap-4 lg:grid-cols-4">
        {(
          [
            ['v.he_k_ws', health.facts.workspaces],
            ['v.he_k_sess', health.facts.sessionsToday],
            ['v.he_k_mcp', health.facts.mcpCallsToday],
            ['v.he_k_drift', health.facts.openDrift],
          ] as const
        ).map(([key, value]) => (
          <Card size="flat" key={key} className="p-4">
            <p className="lbl">{t(key)}</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
          </Card>
        ))}
      </div>

      <Card size="flat" className="mt-4 divide-y">
        {health.checks.length === 0 ? (
          <p className="px-5 py-6 text-center text-[13px] text-muted-foreground">{t('v.he_none')}</p>
        ) : (
          health.checks.map((check, index) => (
            <div key={`${index}:${check.text}`} className="flex items-start gap-3 px-5 py-3">
              <span className={`mt-0.5 ${MARK[check.level].cls}`}>
                <Icon n={MARK[check.level].icon} />
              </span>
              <span className="sr-only">{t(MARK[check.level].label)}</span>
              <p className="flex-1 text-[13px] break-words">
                <R>{check.text}</R>
              </p>
            </div>
          ))
        )}
      </Card>
    </div>
  );
}
