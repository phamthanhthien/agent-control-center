import { useMemo } from 'react';
import type { HandoffSwitchesResponse } from '@acc/server-client/browser';
import { EmptyPanel } from '@/components/common/EmptyPanel';
import { ErrorState } from '@/components/common/ErrorState';
import { MorphStateIcon } from '@/components/common/MorphStateIcon';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { R } from '@/components/common/Redact';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Card } from '@/components/ui/card';
import { DataTable, DataTableColumnHeader, type DataTableColumnDef } from '@/components/ui/data-table';
import { SectionMotion } from '@/components/common/SectionMotion';
import { useI18n } from '@/hooks/useI18n';
import { ApiError } from '@/services/api/client';
import { useHandoffSwitchesQuery } from '@/services/queries/handoffs/useHandoffSwitchesQuery';
import { SettingsHeader } from '../components/SettingsHeader';

function OnOff({ on }: { on: boolean }) {
  const { t } = useI18n();
  return (
    <StatusBadge kind={on ? 'synced' : 'disabled'}>
      <MorphStateIcon off="minus" on="check" state={on} />
      {on ? t('d.set.on') : t('d.set.off')}
    </StatusBadge>
  );
}

type RepoSwitch = HandoffSwitchesResponse['repos'][number];

const repoRowId = (repo: RepoSwitch) => repo.workspace;

/** Settings > Handoff: the global and per-repo switches (apps/web shows them under Privacy). Read-only until the server has write routes. */
export function HandoffSettingsPage() {
  const { t } = useI18n();
  const query = useHandoffSwitchesQuery();
  const columns = useMemo<DataTableColumnDef<RepoSwitch>[]>(
    () => [
      {
        id: 'workspace',
        accessorFn: (repo) => repo.workspace,
        header: ({ column }) => <DataTableColumnHeader column={column}>{t('d.sk.workspace')}</DataTableColumnHeader>,
        cell: ({ row }) => <R>{row.original.workspace}</R>,
        meta: { cellClassName: 'mono' },
      },
      { id: 'enabled', enableSorting: false, header: () => t('d.set.hs_enabled'), cell: ({ row }) => <OnOff on={row.original.enabled} /> },
      { id: 'inject', enableSorting: false, header: () => t('d.set.hs_inject'), cell: ({ row }) => <OnOff on={row.original.inject} /> },
    ],
    [t]
  );
  if (query.isPending) return <PageSkeleton cards={0} rows={4} />;
  const noDatabase = query.isError && query.error instanceof ApiError && query.error.code === 'unavailable';
  if (query.isError && !noDatabase) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  if (!query.data) return <EmptyPanel icon="db" title={t('d.ws.nodb_title')} text={t('d.ws.nodb_text')} cli="acc handoff on" />;
  const { enabled, inject, summarizeTool, repos } = query.data;
  return (
    <div data-page="settings-handoff" className="max-w-4xl space-y-4">
      <SettingsHeader title={t('d.set.handoff')} sub={t('d.set.handoff_sub')} />
      <SectionMotion index={1}>
        <Card size="flat" render={<section aria-labelledby="h-global" />} className="divide-y">
          <h2 id="h-global" className="px-4 py-3 text-[15px] font-semibold">
            {t('d.set.global')}
          </h2>
          <div className="flex items-center justify-between gap-4 px-4 py-3">
            <div>
              <p className="text-[13px] font-medium">{t('d.set.hs_enabled')}</p>
              <p className="text-xs text-muted-foreground">{t('d.set.hs_enabled_h')}</p>
            </div>
            <OnOff on={enabled} />
          </div>
          <div className="flex items-center justify-between gap-4 px-4 py-3">
            <div>
              <p className="text-[13px] font-medium">{t('d.set.hs_inject')}</p>
              <p className="text-xs text-muted-foreground">{t('d.set.hs_inject_h')}</p>
            </div>
            <OnOff on={inject} />
          </div>
          <div className="flex items-center justify-between gap-4 px-4 py-3">
            <div>
              <p className="text-[13px] font-medium">{t('d.set.hs_summarizer')}</p>
              <p className="text-xs text-muted-foreground">{t('d.set.hs_summarizer_h')}</p>
            </div>
            <span className="mono text-[13px]">{summarizeTool}</span>
          </div>
        </Card>
      </SectionMotion>
      <SectionMotion index={2}>
        <Card size="flat" render={<section aria-labelledby="h-repos" />} className="overflow-hidden">
          <h2 id="h-repos" className="border-b px-4 py-3 text-[15px] font-semibold">
            {t('d.set.per_repo')}
          </h2>
          {repos.length === 0 ? (
            <p className="px-4 py-6 text-center text-[13px] text-muted-foreground">{t('d.set.per_repo_none')}</p>
          ) : (
            <DataTable columns={columns} data={repos} getRowId={repoRowId} layout="auto" density="compact" />
          )}
        </Card>
      </SectionMotion>
      <p className="mono text-xs text-muted-foreground">acc handoff on|off|inject on|inject off [--workspace &lt;id&gt; | --all]</p>
    </div>
  );
}
