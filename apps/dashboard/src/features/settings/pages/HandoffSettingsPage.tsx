import { useMemo } from 'react';
import type { HandoffSwitchesResponse } from '@acc/server-client/browser';
import { EmptyPanel } from '@/components/common/EmptyPanel';
import { ErrorState } from '@/components/common/ErrorState';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { R } from '@/components/common/Redact';
import { StatusSwitch } from '@/components/common/StatusSwitch';
import { Card } from '@/components/ui/card';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { DataTable, DataTableColumnHeader, type DataTableColumnDef } from '@/components/ui/data-table';
import { SectionMotion } from '@/components/common/SectionMotion';
import { useI18n } from '@/hooks/useI18n';
import { ApiError } from '@/services/api/client';
import { useHandoffSettingMutation } from '@/services/mutations/settings/useHandoffSettingsMutation';
import { useHandoffSwitchesQuery } from '@/services/queries/handoffs/useHandoffSwitchesQuery';
import { SettingsHeader } from '../components/SettingsHeader';

type RepoSwitch = HandoffSwitchesResponse['repos'][number];

const repoRowId = (repo: RepoSwitch) => repo.workspace;

const SUMMARIZERS = ['kiro', 'cursor', 'off'] as const;

/** Settings > Handoff: the global and per-repo switches and the summary tool (apps/web shows them under Privacy), written by the local server. */
export function HandoffSettingsPage() {
  const { t } = useI18n();
  const query = useHandoffSwitchesQuery();
  const setting = useHandoffSettingMutation();
  const busy = setting.isPending;
  const columns = useMemo<DataTableColumnDef<RepoSwitch>[]>(
    () => [
      {
        id: 'workspace',
        accessorFn: (repo) => repo.workspace,
        header: ({ column }) => <DataTableColumnHeader column={column}>{t('d.sk.workspace')}</DataTableColumnHeader>,
        cell: ({ row }) => <R>{row.original.workspace}</R>,
        meta: { cellClassName: 'mono' },
      },
      ...(['enabled', 'inject'] as const).map((key): DataTableColumnDef<RepoSwitch> => ({
        id: key,
        enableSorting: false,
        header: () => t(key === 'enabled' ? 'd.set.hs_enabled' : 'd.set.hs_inject'),
        cell: ({ row }) => (
          <StatusSwitch
            aria-label={`${t(key === 'enabled' ? 'd.set.hs_enabled' : 'd.set.hs_inject')}: ${row.original.workspace}`}
            checked={row.original[key]}
            disabled={busy}
            onCheckedChange={(on: boolean) => setting.mutate({ op: 'handoff-switch', workspaceId: row.original.workspace, key, value: on ? 'on' : 'off' })}
          />
        ),
      })),
    ],
    [t, busy, setting]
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
            <StatusSwitch
              aria-label={t('d.set.hs_enabled')}
              checked={enabled}
              disabled={busy}
              onCheckedChange={(on: boolean) => setting.mutate({ op: 'handoff-switch', workspaceId: '*', key: 'enabled', value: on ? 'inherit' : 'off' })}
            />
          </div>
          <div className="flex items-center justify-between gap-4 px-4 py-3">
            <div>
              <p className="text-[13px] font-medium">{t('d.set.hs_inject')}</p>
              <p className="text-xs text-muted-foreground">{t('d.set.hs_inject_h')}</p>
            </div>
            <StatusSwitch
              aria-label={t('d.set.hs_inject')}
              checked={inject}
              disabled={busy}
              onCheckedChange={(on: boolean) => setting.mutate({ op: 'handoff-switch', workspaceId: '*', key: 'inject', value: on ? 'on' : 'off' })}
            />
          </div>
          <div className="flex items-center justify-between gap-4 px-4 py-3">
            <div>
              <p className="text-[13px] font-medium">{t('d.set.hs_summarizer')}</p>
              <p className="text-xs text-muted-foreground">{t('d.set.hs_summarizer_h')}</p>
            </div>
            <ToggleGroup
              value={[summarizeTool]}
              onValueChange={(next) => {
                const picked = SUMMARIZERS.find((tool) => tool === next[0]);
                // Kiro is the default, so choosing it removes the override.
                if (picked && picked !== summarizeTool) setting.mutate({ op: 'handoff-summarizer', value: picked === 'kiro' ? 'inherit' : picked });
              }}
              spacing={2}
              aria-label={t('d.set.hs_summarizer')}
            >
              {SUMMARIZERS.map((tool) => (
                <ToggleGroupItem
                  key={tool}
                  value={tool}
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  className="h-7 rounded-full px-2.5 text-[12.5px] font-normal text-muted-foreground aria-pressed:border-primary aria-pressed:bg-accent aria-pressed:text-foreground"
                >
                  {t(`d.set.hs_summarizer_${tool}`)}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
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
