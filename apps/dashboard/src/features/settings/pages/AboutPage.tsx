import { AppLink as Link } from '@/components/common/AppLink';
import { ErrorState } from '@/components/common/ErrorState';
import { Icon } from '@/components/common/Icon';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { R } from '@/components/common/Redact';
import { SectionMotion } from '@/components/common/SectionMotion';
import { Card } from '@/components/ui/card';
import { Tag } from '@/components/ui/tag';
import { useI18n } from '@/hooks/useI18n';
import { useSystemQuery } from '@/services/queries/settings/useSystemQuery';
import { SettingsHeader } from '../components/SettingsHeader';
import { SystemTabs } from '../components/SystemTabs';

/** Settings > About: the machine ACC runs on (from `acc init`) and the build facts. Read-only. */
export function AboutPage() {
  const { t, rich } = useI18n();
  const query = useSystemQuery();
  if (query.isPending) {
    return (
      <>
        <SystemTabs />
        <PageSkeleton cards={0} rows={4} />
      </>
    );
  }
  if (query.isError) {
    return (
      <>
        <SystemTabs />
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      </>
    );
  }
  const { machine, version, rulesVersion, spec } = query.data;
  return (
    <>
      <SystemTabs />
      <div data-page="settings-about" className="max-w-4xl space-y-4">
        <SettingsHeader title={t('d.ab.title')} sub={t('d.ab.sub')} />

        <SectionMotion index={1}>
          <Card size="flat" render={<section aria-labelledby="h-mach" />}>
            <div className="flex items-center justify-between border-b px-4 py-3">
              <div className="flex items-center gap-2">
                <Icon n="laptop" />
                <h2 id="h-mach" className="text-[15px] font-semibold">
                  {t('d.ab.machine')}
                </h2>
              </div>
              <Tag>
                <Icon n="lock" className="size-3" />
                {t('d.ab.machine_tag')}
              </Tag>
            </div>
            <dl className="grid grid-cols-[10rem_1fr] gap-y-2 px-4 py-3 text-[13px]">
              <dt className="text-muted-foreground">{t('d.ab.hostname')}</dt>
              <dd className="mono">{machine ? <R kind="machine">{machine.hostname}</R> : '—'}</dd>
              <dt className="text-muted-foreground">{t('d.ab.os')}</dt>
              <dd>{machine?.os ?? '—'}</dd>
              <dt className="text-muted-foreground">{t('d.ab.machine_id')}</dt>
              <dd className="mono">{machine ? <R kind="machine">{machine.machineId}</R> : '—'}</dd>
              <dt className="text-muted-foreground">{t('d.ab.node')}</dt>
              <dd className="mono">{machine?.node ?? '—'}</dd>
              <dt className="text-muted-foreground">{t('d.ab.detected_on')}</dt>
              <dd>
                {machine?.detectedOn ?? '—'} (<span className="mono">acc init</span>)
              </dd>
            </dl>
            <p className="border-t bg-muted/40 px-4 py-2.5 text-xs text-muted-foreground">
              {rich('d.ab.no_setup', {
                link: (
                  <Link href="/settings/machines" className="text-primary hover:underline">
                    {t('d.ab.machines_page')}
                  </Link>
                ),
                cmd: <span className="mono">acc init</span>,
              })}
            </p>
          </Card>
        </SectionMotion>

        <SectionMotion index={2}>
          <Card size="flat" render={<section aria-labelledby="h-about" />}>
            <div className="flex items-center gap-2 border-b px-4 py-3">
              <Icon n="info" />
              <h2 id="h-about" className="text-[15px] font-semibold">
                {t('d.ab.about')}
              </h2>
            </div>
            <dl className="grid grid-cols-[10rem_1fr] gap-y-2 px-4 py-3 text-[13px]">
              <dt className="text-muted-foreground">{t('d.ab.cli_web')}</dt>
              <dd className="mono">{version}</dd>
              <dt className="text-muted-foreground">{t('d.ab.rule_set')}</dt>
              <dd className="mono">
                {rulesVersion ? `rules@${rulesVersion}` : '—'}{' '}
                <Link href="/library/versions" className="ml-2 font-sans text-xs text-primary hover:underline">
                  {t('d.ab.versions')}
                </Link>
              </dd>
              <dt className="text-muted-foreground">{t('d.ab.spec')}</dt>
              <dd className="mono">{spec ?? '—'}</dd>
              <dt className="text-muted-foreground">{t('d.ab.keyboard')}</dt>
              <dd>
                {rich('d.ab.kbd', {
                  palette: <span className="kbd">⌘K</span>,
                  g: <span className="kbd">g</span>,
                  o: <span className="kbd">o</span>,
                  help: <span className="kbd">?</span>,
                })}
              </dd>
            </dl>
          </Card>
        </SectionMotion>
      </div>
    </>
  );
}
