import { Ago, Stamp } from '@/components/common/RepoCommon';
import { AppLink as Link } from '@/components/common/AppLink';
import { ErrorState } from '@/components/common/ErrorState';
import { Icon, type IconName } from '@/components/common/Icon';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { R } from '@/components/common/Redact';
import { SectionMotion, Stagger, StaggerItem } from '@/components/common/SectionMotion';
import { SoonButton } from '@/components/common/SoonButton';
import { StatusBadge, type StatusKind } from '@/components/common/StatusBadge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/common/DataTable';
import { Card } from '@/components/ui/card';
import { Tag } from '@/components/ui/tag';
import type { MessageKey } from '@/configs/i18n';
import { useI18n } from '@/hooks/useI18n';
import { ApiError } from '@/services/api/client';
import { useMachinesQuery } from '@/services/queries/setup/useMachinesQuery';
import { useWorkspacesQuery } from '@/services/queries/workspaces/useWorkspacesQuery';
import { buildMachines, type RowStatus } from '../lib/machines';
import { SettingsHeader } from '../components/SettingsHeader';

const CHIP: Record<Exclude<RowStatus, 'behind'>, { kind: StatusKind; icon: IconName; label: MessageKey }> = {
  drift: { kind: 'drift', icon: 'alert', label: 'v.mc_st_drift' },
  synced: { kind: 'synced', icon: 'check', label: 'v.mc_st_synced' },
  running: { kind: 'running', icon: 'loader', label: 'v.mc_st_running' },
  error: { kind: 'error', icon: 'x', label: 'v.mc_st_error' },
  disabled: { kind: 'disabled', icon: 'minus', label: 'v.mc_st_disabled' },
};

/** Settings > Machines (apps/web app/settings/machines): the machines that share this registry, read-only. */
export function MachinesPage() {
  const { t, rich } = useI18n();
  const machines = useMachinesQuery();
  const workspaces = useWorkspacesQuery();
  if (machines.isPending || workspaces.isPending) return <PageSkeleton cards={2} rows={4} />;
  if (machines.isError) return <ErrorState error={machines.error} onRetry={() => void machines.refetch()} />;
  // No database yet answers 503 unavailable: this machine alone, with no runs, is the empty state.
  const noDatabase = workspaces.isError && workspaces.error instanceof ApiError && workspaces.error.code === 'unavailable';
  if (workspaces.isError && !noDatabase) return <ErrorState error={workspaces.error} onRetry={() => void workspaces.refetch()} />;
  const core = workspaces.data ?? { ids: [], workspaces: [], runs: [], drift: [], driftFiles: [], targets: [] };
  const { rulesVersion, local, missingWorkspaces } = machines.data;
  const nowMs = Math.max(machines.dataUpdatedAt, workspaces.dataUpdatedAt || workspaces.errorUpdatedAt);
  const { cards, rows } = buildMachines(
    core,
    local ? { machineId: local.machineId, os: local.os, acc: local.acc, node: local.node } : null,
    rulesVersion,
    new Set(missingWorkspaces)
  );
  const init = <span className="mono">acc init</span>;
  const cmd = (text: string) => <span className="mono">{text}</span>;
  return (
    <div data-page="machines" className="mx-auto max-w-[1440px] space-y-4">
      <SettingsHeader
        title={t('v.mc_title')}
        sub={cards.length === 1 ? t('v.mc_sub_one') : t('v.mc_sub_n', { n: cards.length })}
        actions={
          <>
            <span className="mono hidden text-xs text-muted-foreground lg:inline">acc init</span>
            <SoonButton hint={t('v.mc_add_hint')}>
              <Icon n="plus" />
              {t('v.mc_add')}
              <Tag className="ml-1">{t('v.mc_na')}</Tag>
            </SoonButton>
          </>
        }
      />

      <SectionMotion index={1} className="flex items-center gap-3 rounded-lg border bg-muted/50 px-4 py-3 text-[13px]">
        <Icon n="info" className="text-primary" />
        <p className="flex-1">{rich('v.mc_info', { cmd: init, cmd2: init })}</p>
      </SectionMotion>

      {cards.length === 0 ? (
        <SectionMotion index={2}>
          <Card size="flat" className="px-4 py-12 text-center">
            <Icon n="laptop" className="mx-auto size-8 text-muted-foreground" />
            <p className="mt-2 text-sm font-medium">{t('v.mc_empty_t')}</p>
            <p className="text-xs text-muted-foreground">{rich('v.mc_empty_s', { cmd: init })}</p>
          </Card>
        </SectionMotion>
      ) : (
        <Stagger className="grid gap-4 md:grid-cols-2">
          {cards.map((mc) => (
            <StaggerItem key={mc.id}>
              <Card size="flat" render={<article />} aria-labelledby={`m-${mc.id}`}>
                <div className="flex items-center gap-2 border-b px-4 py-3">
                  <Icon n={mc.current ? 'laptop' : 'monitor'} className="size-5" />
                  <h2 id={`m-${mc.id}`} className="mono text-[15px] font-semibold">
                    <R kind="machine">{mc.id}</R>
                  </h2>
                  {mc.current ? <Tag>{t('v.mc_this')}</Tag> : null}
                  {mc.current ? (
                    <StatusBadge kind="synced" className="ml-auto">
                      <Icon n="check" />
                      {t('v.mc_online')}
                    </StatusBadge>
                  ) : mc.behind ? (
                    <StatusBadge kind="drift" className="ml-auto">
                      <Icon n="alert" />
                      {t('v.mc_behind', { v: rulesVersion ?? '' })}
                    </StatusBadge>
                  ) : null}
                </div>
                <dl className="grid grid-cols-[8rem_1fr] gap-y-1.5 px-4 py-3 text-[13px]">
                  <dt className="text-muted-foreground">{t('v.mc_os')}</dt>
                  <dd>{mc.os ?? '\u2014'}</dd>
                  <dt className="text-muted-foreground">{t('v.mc_id')}</dt>
                  <dd className="mono">
                    <R kind="machine">{mc.id}</R>
                  </dd>
                  <dt className="text-muted-foreground">{t('v.mc_accnode')}</dt>
                  <dd className="mono">
                    {mc.acc ?? '\u2014'} · {mc.node ?? '\u2014'}
                  </dd>
                  <dt className="text-muted-foreground">{t('v.mc_rules')}</dt>
                  <dd className="mono">
                    {mc.rulesVersion ?? '\u2014'}
                    {mc.rulesVersion && !mc.behind && mc.rulesVersion === rulesVersion ? (
                      <span className="font-sans text-xs text-synced"> {t('v.mc_latest')}</span>
                    ) : null}
                  </dd>
                  <dt className="text-muted-foreground">{t('v.mc_detected')}</dt>
                  <dd>
                    <Stamp iso={mc.firstSeen} />
                  </dd>
                  <dt className="text-muted-foreground">{mc.current ? t('v.mc_last_sync') : t('v.mc_last_seen')}</dt>
                  <dd>
                    <Ago iso={mc.lastSeen} nowMs={nowMs} />
                  </dd>
                  <dt className="text-muted-foreground">{t('v.mc_open_drift')}</dt>
                  <dd>
                    {mc.openDrift > 0 ? (
                      <StatusBadge kind="drift">
                        <Icon n="alert" />
                        {mc.openDrift === 1 ? t('v.mc_files_one') : t('v.mc_files_n', { n: mc.openDrift })}
                      </StatusBadge>
                    ) : (
                      <StatusBadge kind="synced">
                        <Icon n="check" />
                        {t('v.mc_none')}
                      </StatusBadge>
                    )}
                  </dd>
                </dl>
              </Card>
            </StaggerItem>
          ))}
        </Stagger>
      )}

      <SectionMotion index={3}>
        <Card size="flat" render={<section />} className="overflow-hidden" aria-labelledby="h-ws">
          <div className="flex items-center justify-between border-b px-4 py-3">
            <h2 id="h-ws" className="text-[15px] font-semibold">
              {t('v.mc_ws_title')}
            </h2>
            <Link href="/workspaces" className="text-xs text-primary hover:underline">
              {t('v.mc_ws_link')}
            </Link>
          </div>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('v.mc_th_machine')}</TableHead>
                <TableHead>{t('v.mc_th_ws')}</TableHead>
                <TableHead>{t('v.mc_th_path')}</TableHead>
                <TableHead>{t('v.mc_th_rules')}</TableHead>
                <TableHead>{t('v.mc_th_status')}</TableHead>
                <TableHead>{t('v.mc_th_sync')}</TableHead>
                <TableHead className="text-right">{t('v.mc_th_drift')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => {
                const chip = row.status === 'behind' ? { kind: 'drift' as const, icon: 'alert' as const } : CHIP[row.status];
                return (
                  <TableRow key={`${row.machineId}/${row.workspaceId}`} className="hover:bg-accent/50">
                    <TableCell className="mono">
                      <R kind="machine">{row.machineId}</R>
                    </TableCell>
                    <TableCell className="mono">
                      <Link href={`/workspaces/${encodeURIComponent(row.workspaceId)}`} className="hover:underline">
                        <R>{row.workspaceId}</R>
                      </Link>
                    </TableCell>
                    <TableCell className={`mono text-xs ${row.current && row.pathMissing ? 'text-error' : 'text-muted-foreground'}`}>
                      {row.current ? row.pathMissing ? t('v.mc_path_missing') : <R>{row.path}</R> : '\u2014'}
                    </TableCell>
                    <TableCell className="mono">{row.rulesVersion}</TableCell>
                    <TableCell>
                      <StatusBadge kind={chip.kind}>
                        <Icon n={chip.icon} className={row.status === 'running' ? 'animate-spin' : ''} />
                        {row.status === 'behind' ? t('v.mc_behind', { v: rulesVersion ?? '' }) : t(CHIP[row.status].label)}
                      </StatusBadge>
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      <Ago iso={row.startedAt} nowMs={nowMs} />
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{row.status === 'error' && row.current && row.pathMissing ? '\u2014' : row.drift}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          {rows.length === 0 ? <p className="px-4 py-8 text-center text-xs text-muted-foreground">{rich('v.mc_no_runs', { cmd: cmd('acc sync') })}</p> : null}
          <p className="border-t bg-muted/40 px-4 py-2 text-xs text-muted-foreground">{rich('v.mc_foot', { cmd: cmd('acc sync') })}</p>
        </Card>
      </SectionMotion>
    </div>
  );
}
