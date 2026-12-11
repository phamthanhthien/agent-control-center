import type { OverviewBudget, OverviewReport } from '@acc/server-client/browser';
import { Ago } from '@/components/common/Ago';
import { AppLink } from '@/components/common/AppLink';
import { Icon } from '@/components/common/Icon';
import { R } from '@/components/common/Redact';
import { RepoStatusChip } from '@/components/common/RepoStatusChip';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Card } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useI18n } from '@/hooks/useI18n';
import { fmtTokens } from '@/lib/format';

/** The heaviest agent's estimated tokens, from the cache. The level is also written as text, not colour alone. */
function ContextTotal({ total }: { total: OverviewBudget | null }) {
  const { t } = useI18n();
  if (!total)
    return (
      <span className="text-muted-foreground" title={t('v.ov_ws_ctx_tip')}>
        —
      </span>
    );
  const tone = total.level === 'over' ? 'text-error' : total.level === 'warn' ? 'text-drift' : '';
  return (
    <span className={`mono ${tone}`} title={`${t('v.ov_ws_ctx_tip')} (${total.agentId})`} data-level={total.level}>
      {fmtTokens(total.total)}
      {total.level === 'ok' ? '' : total.level === 'over' ? ' ▲' : ' !'}
    </span>
  );
}

/** Workspaces with status, rules on, context budget and last sync. */
export function WorkspacesCard({ data }: { data: OverviewReport }) {
  const { t } = useI18n();
  return (
    <Card size="flat" className="col-span-3 overflow-hidden">
      <div className="flex items-center justify-between px-5 py-4">
        <h2 className="text-[15px] font-semibold">{t('v.ov_ws_title')}</h2>
        <AppLink className="text-[13px] text-primary hover:underline" href="/workspaces">
          {t('v.ov_ws_all')}
        </AppLink>
      </div>
      {data.repos.length === 0 ? (
        <div className="px-5 pb-10 text-center">
          <Icon n="folder" className="mx-auto size-8 text-muted-foreground" />
          <p className="mt-2 text-sm font-medium">{t('v.ov_ws_none')}</p>
          <p className="text-xs text-muted-foreground">{t('v.ov_ws_none_h')}</p>
        </div>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('v.ov_ws_col_ws')}</TableHead>
              <TableHead>{t('v.ov_ws_col_status')}</TableHead>
              <TableHead className="text-right">{t('v.ov_ws_col_rules')}</TableHead>
              <TableHead className="text-right">{t('v.ov_ws_col_ctx')}</TableHead>
              <TableHead className="text-right">{t('v.ov_ws_col_last')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.repos.map((r) => (
              <TableRow key={r.id} className="hover:bg-accent/40">
                <TableCell className="mono">
                  <AppLink href={`/workspaces/${encodeURIComponent(r.id)}`} className="hover:underline">
                    <R kind="repo">{r.id}</R>
                  </AppLink>
                </TableCell>
                <TableCell>
                  {r.status === 'drift' ? <StatusBadge kind="drift">{t('v.ov_drift_chip')}</StatusBadge> : <RepoStatusChip status={r.status} drift={r.drift} />}
                </TableCell>
                <TableCell className="text-right tabular-nums">{r.rulesOn}</TableCell>
                <TableCell className="text-right tabular-nums">
                  <ContextTotal total={r.budget} />
                </TableCell>
                <TableCell className="text-right text-muted-foreground">
                  <Ago iso={r.lastSyncAt} nowMs={data.nowMs} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Card>
  );
}
