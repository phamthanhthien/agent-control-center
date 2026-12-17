import { useEffect, useState } from 'react';
import { Ago } from '@/components/common/Ago';
import { AppLink } from '@/components/common/AppLink';
import { ErrorState } from '@/components/common/ErrorState';
import { Icon } from '@/components/common/Icon';
import { MorphIcon } from '@/components/common/MorphIcon';
import { SectionMotion, Stagger, StaggerItem } from '@/components/common/SectionMotion';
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

/** How long the Run again button shows a tick after a run ends. */
const DONE_MS = 1500;

/** A flag that turns itself off `DONE_MS` after it is set: the Run again button shows a tick for that long. */
function useFlash(): [boolean, () => void] {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!on) return;
    const timer = window.setTimeout(() => setOn(false), DONE_MS);
    return () => window.clearTimeout(timer);
  }, [on]);
  return [on, () => setOn(true)];
}

/** Settings > Health: the checks of `acc doctor` and four counters. Running again reads the report again. */
export function HealthPage() {
  const { t } = useI18n();
  const query = useHealthReportQuery();
  const shell = useShellQuery();
  // Only a run the user asked for ends in a tick; background refetches keep the plain icon.
  const [ran, flash] = useFlash();
  if (query.isPending) return <PageSkeleton cards={4} rows={4} />;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  const health = query.data;
  const bad = health.counts.warn + health.counts.fail;
  const machine = shell.data?.machines.find((m) => m.current)?.id ?? shell.data?.machines[0]?.id ?? '\u2014';
  // No machine registered (acc init not run) or no workspace yet: point to the setup wizard once the shell has answered.
  const needsSetup = Boolean(shell.data) && (!shell.data?.machines.some((m) => m.current) || health.facts.workspaces === 0);
  return (
    <div data-page="health" className="max-w-4xl">
      <SettingsHeader title={t('v.he_title')} sub={t('v.he_sub')} />

      {needsSetup ? (
        <SectionMotion index={1}>
          <Card size="flat" data-testid="health-setup" className="mt-6 flex items-center gap-4 border-primary/40 bg-primary/5 p-5">
            <span className="grid size-10 place-items-center rounded-full bg-primary/15 text-primary">
              <Icon n="flag" />
            </span>
            <div className="flex-1">
              <p className="font-medium">{t('v.he_setup_title')}</p>
              <p className="text-[13px] text-muted-foreground">{t('v.he_setup_sub')}</p>
            </div>
            <Button render={<AppLink href="/settings/onboarding" />} nativeButton={false}>
              {t('v.he_setup_cta')}
            </Button>
          </Card>
        </SectionMotion>
      ) : null}

      <SectionMotion index={1}>
        <Card size="flat" className="mt-6 flex items-center gap-4 p-5">
          <span className={`grid size-10 place-items-center rounded-full ${bad ? 'bg-error/15 text-error' : 'bg-synced/15 text-synced'}`}>
            <MorphIcon n={bad ? 'alert' : 'check'} />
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
          <Button
            type="button"
            variant="secondary"
            title="acc doctor"
            disabled={query.isFetching}
            onClick={() => void query.refetch().then((result) => (result.isError ? undefined : flash()))}
          >
            <MorphIcon n={ran ? 'check' : 'refresh'} className={query.isFetching ? 'animate-spin' : ''} />
            {t('v.he_run')}
          </Button>
        </Card>
      </SectionMotion>

      <Stagger className="mt-4 grid grid-cols-2 gap-4 lg:grid-cols-4">
        {(
          [
            ['v.he_k_ws', health.facts.workspaces],
            ['v.he_k_sess', health.facts.sessionsToday],
            ['v.he_k_mcp', health.facts.mcpCallsToday],
            ['v.he_k_drift', health.facts.openDrift],
          ] as const
        ).map(([key, value]) => (
          <StaggerItem key={key}>
            <Card size="flat" className="p-4">
              <p className="lbl">{t(key)}</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
            </Card>
          </StaggerItem>
        ))}
      </Stagger>

      <SectionMotion index={2}>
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
      </SectionMotion>
    </div>
  );
}
