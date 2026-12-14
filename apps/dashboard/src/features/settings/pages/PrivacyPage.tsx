import { CodeCopy } from '@/components/common/CodeCopy';
import { EmptyPanel } from '@/components/common/EmptyPanel';
import { ErrorState } from '@/components/common/ErrorState';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { R } from '@/components/common/Redact';
import { SectionMotion } from '@/components/common/SectionMotion';
import { StatusSwitch } from '@/components/common/StatusSwitch';
import { Card } from '@/components/ui/card';
import { useI18n } from '@/hooks/useI18n';
import { ApiError } from '@/services/api/client';
import { useContentSwitchMutation, useTelemetrySwitchMutation } from '@/services/mutations/settings/usePrivacyMutations';
import { usePrivacyQuery } from '@/services/queries/settings/usePrivacyQuery';
import { SettingsHeader } from '../components/SettingsHeader';

const PURGE_COMMAND = 'acc content purge --workspace <id> --yes';

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return bytes >= 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${bytes} B`;
}

/** Settings > Privacy: the telemetry switch of this machine and the session-content switch of every workspace. */
export function PrivacyPage() {
  const { t } = useI18n();
  const query = usePrivacyQuery();
  const telemetry = useTelemetrySwitchMutation();
  const content = useContentSwitchMutation();
  if (query.isPending) return <PageSkeleton cards={0} rows={4} />;
  const noDatabase = query.isError && query.error instanceof ApiError && query.error.code === 'unavailable';
  if (query.isError && !noDatabase) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  if (!query.data) return <EmptyPanel icon="db" title={t('d.ws.nodb_title')} text={t('d.ws.nodb_text')} cli="acc init" />;
  const data = query.data;
  return (
    <div data-page="settings-privacy" className="max-w-4xl space-y-4">
      <SettingsHeader title={t('d.pv.title')} sub={t('d.pv.sub')} />
      <SectionMotion index={1}>
        <Card size="flat" render={<section aria-labelledby="h-telemetry" />} className="flex items-center justify-between gap-4 px-4 py-3">
          <div>
            <h2 id="h-telemetry" className="text-[15px] font-semibold">
              {t('d.pv.telemetry')}
            </h2>
            <p className="mt-1 max-w-2xl text-xs text-muted-foreground">{t('d.pv.telemetry_h')}</p>
          </div>
          <StatusSwitch
            data-pref="telemetry"
            aria-label={t('d.pv.telemetry')}
            checked={data.telemetry}
            disabled={telemetry.isPending}
            onCheckedChange={(on: boolean) => telemetry.mutate({ on })}
          />
        </Card>
      </SectionMotion>
      <SectionMotion index={2}>
        <Card size="flat" render={<section aria-labelledby="h-content" />}>
          <div className="border-b px-4 py-3">
            <h2 id="h-content" className="text-[15px] font-semibold">
              {t('d.pv.content')}
            </h2>
            <p className="mt-1 max-w-2xl text-xs text-muted-foreground">{t('d.pv.content_h')}</p>
          </div>
          {data.content.length === 0 ? (
            <p className="px-4 py-6 text-center text-[13px] text-muted-foreground">{t('d.pv.none')}</p>
          ) : (
            <ul className="divide-y">
              {data.content.map((row) => (
                <li key={row.workspace} className="flex items-center justify-between gap-4 px-4 py-3">
                  <div className="min-w-0">
                    <p className="mono truncate text-[13px] font-medium">
                      <R>{row.workspace}</R>
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {t('d.pv.stored', { sessions: row.sessions, records: row.records, size: formatBytes(row.bytes) })}
                    </p>
                  </div>
                  <StatusSwitch
                    aria-label={`${t('d.pv.capture')}: ${row.workspace}`}
                    checked={row.on}
                    disabled={content.isPending && content.variables?.workspaceId === row.workspace}
                    onCheckedChange={(on: boolean) => content.mutate({ workspaceId: row.workspace, on })}
                  />
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap items-center gap-2 border-t px-4 py-3 text-xs text-muted-foreground">
            <span>{t('d.pv.capture_h')}</span>
            <span>
              {t('d.pv.stored_in')} <span className="mono">{data.contentDir}</span>. {t('d.pv.purge')}
            </span>
            <CodeCopy cmd={PURGE_COMMAND} />
          </div>
        </Card>
      </SectionMotion>
    </div>
  );
}
