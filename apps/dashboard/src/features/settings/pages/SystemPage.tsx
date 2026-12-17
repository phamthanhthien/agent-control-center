import { AppLink as Link } from '@/components/common/AppLink';
import { CopyButton } from '@/components/common/CopyButton';
import { ErrorState } from '@/components/common/ErrorState';
import { Icon } from '@/components/common/Icon';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { R } from '@/components/common/Redact';
import { SectionMotion } from '@/components/common/SectionMotion';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Tag } from '@/components/ui/tag';
import { useI18n } from '@/hooks/useI18n';
import { useSystemQuery } from '@/services/queries/settings/useSystemQuery';
import { SettingsHeader } from '../components/SettingsHeader';
import { SystemTabs } from '../components/SystemTabs';

const INIT_COMMAND = 'acc init --registry <path>';
/** The port the HTTP transport will use. The field is disabled: HTTP is not part of Phase 1. */
const RESERVED_PORT = '3738';

/** Settings > Paths & database: where ACC keeps its database and registry, and how the MCP server and dashboard run. Read-only. */
export function SystemPage() {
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
  const data = query.data;
  return (
    <>
      <SystemTabs />
      <div data-page="settings-system" className="max-w-4xl space-y-4">
        <SettingsHeader title={t('d.sys.title')} sub={t('d.sys.sub')} />

        <SectionMotion index={1}>
          <Card size="flat" render={<section aria-labelledby="h-path" />}>
            <div className="flex items-center justify-between border-b px-4 py-3">
              <div className="flex items-center gap-2">
                <Icon n="db" />
                <h2 id="h-path" className="text-[15px] font-semibold">
                  {t('d.sys.paths')}
                </h2>
              </div>
              <Tag>
                <Icon n="lock" className="size-3" />
                {t('d.sys.read_only')}
              </Tag>
            </div>
            <dl className="divide-y text-[13px]">
              <div className="flex flex-wrap items-center gap-3 px-4 py-3">
                <dt className="w-40 text-muted-foreground">{t('d.sys.database')}</dt>
                <dd className="mono flex flex-1 items-center gap-2">
                  {data.dbPath}
                  <CopyButton text={data.dbPath} />
                </dd>
                <dd className="text-xs text-muted-foreground">{data.dbInfo ?? t('d.sys.db_none')}</dd>
              </div>
              <div className="flex flex-wrap items-center gap-3 px-4 py-3">
                <dt className="w-40 text-muted-foreground">{t('d.sys.registry')}</dt>
                <dd className="mono flex flex-1 items-center gap-2">
                  {data.registryPath ? (
                    <>
                      <R>{data.registryPath}</R>
                      <CopyButton text={data.registryPath} />
                    </>
                  ) : (
                    '—'
                  )}
                </dd>
                <dd>
                  {data.registryPath ? (
                    <StatusBadge kind="synced">
                      <Icon n="check" />
                      {t('d.sys.found')}
                    </StatusBadge>
                  ) : (
                    <StatusBadge kind="error">
                      <Icon n="x" />
                      {t('d.sys.not_found')}
                    </StatusBadge>
                  )}
                </dd>
              </div>
              <div className="flex flex-wrap items-center gap-3 px-4 py-3">
                <dt className="w-40 text-muted-foreground">{t('d.sys.reg_contents')}</dt>
                <dd className="mono flex-1 text-xs">{data.registryContents.length ? data.registryContents.join(' ') : '—'}</dd>
                <dd className="text-xs text-muted-foreground">{data.counts ?? '—'}</dd>
              </div>
            </dl>
            <div className="flex flex-wrap items-center gap-2 border-t bg-muted/40 px-4 py-2.5 text-xs text-muted-foreground">
              {rich('d.sys.change', { cmd: <span className="mono rounded-sm border bg-muted px-1.5 py-0.5 text-foreground">{INIT_COMMAND}</span> })}
              <CopyButton text={INIT_COMMAND} />
            </div>
          </Card>
        </SectionMotion>

        <SectionMotion index={2}>
          <Card size="flat" render={<section aria-labelledby="h-mcp" />}>
            <div className="flex items-center justify-between border-b px-4 py-3">
              <div className="flex items-center gap-2">
                <Icon n="server" />
                <h2 id="h-mcp" className="text-[15px] font-semibold">
                  {t('d.sys.mcp')}
                </h2>
              </div>
              <Link href="/library/mcp" className="text-xs text-primary hover:underline">
                {t('d.sys.mcp_link')}
              </Link>
            </div>
            <dl className="divide-y text-[13px]">
              <div className="flex flex-wrap items-center gap-3 px-4 py-3">
                <dt className="w-40 text-muted-foreground">{t('d.sys.stdio')}</dt>
                <dd className="flex-1">
                  <StatusBadge kind="synced">
                    <Icon n="check" />
                    {t('d.sys.ready')}
                  </StatusBadge>{' '}
                  <span className="ml-2 text-xs text-muted-foreground">{t('d.sys.stdio_h')}</span>
                </dd>
                <dd className="mono text-xs">acc mcp</dd>
              </div>
              <div className="flex flex-wrap items-center gap-3 px-4 py-3">
                <dt className="w-40 text-muted-foreground">{t('d.sys.last_call')}</dt>
                <dd className="flex-1 text-xs">{t('d.sys.no_calls')}</dd>
                <dd className="text-xs text-muted-foreground">—</dd>
              </div>
              <div className="flex flex-wrap items-center gap-3 px-4 py-3">
                <dt className="w-40 text-muted-foreground">{t('d.sys.http_port')}</dt>
                <dd className="flex flex-1 items-center gap-2">
                  <Input className="mono w-24" defaultValue={RESERVED_PORT} disabled aria-label={t('d.sys.http_port')} />
                  <Tag>{t('d.sys.later')}</Tag>
                  <span className="text-xs text-muted-foreground">{t('d.sys.http_h')}</span>
                </dd>
              </div>
              <div className="flex flex-wrap items-center gap-3 px-4 py-3">
                <dt className="w-40 text-muted-foreground">{t('d.sys.dashboard')}</dt>
                <dd className="mono flex-1">{window.location.host}</dd>
                <dd className="text-xs text-muted-foreground">{t('d.sys.localhost')}</dd>
              </div>
            </dl>
          </Card>
        </SectionMotion>
      </div>
    </>
  );
}
