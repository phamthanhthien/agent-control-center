import { useMemo, type ReactNode } from 'react';
import type { SessionListRow } from '@acc/server-client/browser';
import { useNavigate } from '@tanstack/react-router';
import { AppLink } from '@/components/common/AppLink';
import { Html } from '@/components/common/Html';
import { Icon } from '@/components/common/Icon';
import { R } from '@/components/common/Redact';
import { DayClock, RulesChip, SessionStatusChip, ToolCell } from '@/components/common/SessionChips';
import { StatusBadge } from '@/components/common/StatusBadge';
import { Tip } from '@/components/common/Tip';
import { Badge, badgeVariants } from '@/components/ui/badge';
import { DataTable, DataTablePager, type DataTableColumnDef } from '@/components/ui/data-table';
import type { MessageKey } from '@/configs/i18n';
import { useI18n } from '@/hooks/useI18n';
import { fmtDur } from '@/lib/format';
import { cn } from '@/lib/utils';

function Head({ k, tip }: { k: MessageKey; tip?: string }) {
  return (
    <>
      <Html k={k} />
      {tip ? <Tip k={tip} /> : null}
    </>
  );
}

function useColumns(): DataTableColumnDef<SessionListRow>[] {
  const { t } = useI18n();
  return useMemo<DataTableColumnDef<SessionListRow>[]>(
    () => [
      {
        id: 'tool',
        header: () => <Head k="s.s.c.tool" />,
        cell: ({ row }) => {
          const x = row.original;
          return (
            <>
              <AppLink
                className="inline-flex items-center gap-1.5 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                href={`/sessions/${encodeURIComponent(x.id)}`}
              >
                <ToolCell tool={x.tool} />
              </AppLink>
              {x.inferred ? (
                <Tip k="inferred_session" className={cn(badgeVariants({ variant: 'tag', size: 'sm' }), 'ml-1.5')}>
                  {t('s.s.inferred')}
                </Tip>
              ) : null}
              {x.imported ? (
                <Badge variant="secondary" className="ml-1.5">
                  {t('s.s.imported')}
                </Badge>
              ) : null}
              {x.subagent ? (
                <Badge variant="tag" className="ml-1.5" title={x.subagent}>
                  {t('s.s.sub')}
                </Badge>
              ) : null}
              {x.tokens !== null ? (
                <span className="mono ml-1.5 text-xs text-muted-foreground">{t('s.s.tokens', { n: x.tokens.toLocaleString('en-US') })}</span>
              ) : null}
              {x.title ? (
                <span className="block max-w-[32ch] truncate text-xs text-muted-foreground">
                  <R>{x.title}</R>
                </span>
              ) : null}
            </>
          );
        },
      },
      {
        id: 'repo',
        header: () => <Head k="s.s.c.repo" />,
        meta: { cellClassName: 'mono text-xs whitespace-nowrap' },
        cell: ({ row }) => {
          const x = row.original;
          return x.originPath && x.repo === 'unassigned' ? (
            <span title={x.originPath}>
              <R kind="repo">{x.originPath.split('/').filter(Boolean).pop() ?? x.originPath}</R>
            </span>
          ) : (
            <R kind="repo">{x.repo}</R>
          );
        },
      },
      {
        id: 'start',
        header: () => <Head k="s.s.c.start" />,
        meta: { cellClassName: 'whitespace-nowrap text-muted-foreground' },
        cell: ({ row }) => {
          const x = row.original;
          return (
            <>
              <DayClock iso={x.startedAt} d={x.startD} />
              {x.startD !== x.d ? (
                <span className="block text-xs">
                  {t('s.s.last')} <DayClock iso={x.lastEventAt} d={x.d} />
                </span>
              ) : null}
            </>
          );
        },
      },
      {
        id: 'duration',
        header: () => <Head k="s.s.c.dur" />,
        meta: { cellClassName: 'mono text-xs' },
        cell: ({ row }) => `${fmtDur(row.original.durationMs)}${row.original.status === 'running' ? '…' : ''}`,
      },
      {
        id: 'mode',
        header: () => <Head k="s.s.c.mode" />,
        meta: { cellClassName: 'mono text-xs whitespace-nowrap text-muted-foreground' },
        cell: ({ row }) => [row.original.mode, row.original.model].filter(Boolean).join(' · ') || '—',
      },
      { id: 'turns', header: () => <Head k="s.s.c.turns" />, meta: { align: 'right', cellClassName: 'mono text-xs' }, cell: ({ row }) => row.original.turns },
      {
        id: 'calls',
        header: () => <Head k="s.s.c.calls" />,
        meta: { align: 'right', cellClassName: 'mono text-xs' },
        cell: ({ row }): ReactNode => (
          <>
            {row.original.calls}
            {row.original.fail ? (
              <>
                {' '}
                <span className="text-error" title={`${row.original.fail} failed`}>
                  ({row.original.fail})
                </span>
              </>
            ) : null}
          </>
        ),
      },
      { id: 'files', header: () => <Head k="s.s.c.files" />, meta: { align: 'right', cellClassName: 'mono text-xs' }, cell: ({ row }) => row.original.files },
      { id: 'rules', header: () => <Head k="s.s.c.rules" tip="rules_source" />, cell: ({ row }) => <RulesChip source={row.original.rules} /> },
      {
        id: 'locked',
        header: () => <Head k="s.s.c.locked" tip="locked_edit" />,
        cell: ({ row }) =>
          row.original.locked ? (
            <StatusBadge kind="error" tip="locked_edit">
              <Icon n="lock" />
              {t('s.s.lockedn', { n: row.original.locked })}
            </StatusBadge>
          ) : (
            <span className="text-muted-foreground">—</span>
          ),
      },
      { id: 'status', header: () => <Head k="s.s.c.status" />, cell: ({ row }) => <SessionStatusChip status={row.original.status} /> },
    ],
    [t]
  );
}

/** One server page of sessions, with the pager and counts in the footer. */
export function SessionsTable({
  rows,
  total,
  page,
  pageSize,
  onPage,
  onClear,
  toolbar,
}: {
  rows: SessionListRow[];
  total: number;
  page: number;
  pageSize: number;
  onPage: (page: number) => void;
  onClear: () => void;
  toolbar: ReactNode;
}) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const columns = useColumns();
  return (
    <DataTable
      columns={columns}
      data={rows}
      getRowId={(row) => row.id}
      pagination={{ mode: 'server', pageIndex: page - 1, pageSize, rowCount: total, onPageChange: (index) => onPage(index + 1) }}
      rowClassName="hover:bg-accent/50"
      onRowClick={(row) => void navigate({ to: '/$', params: { _splat: `sessions/${row.id}` } })}
      toolbar={() => toolbar}
      empty={
        <>
          <Html k="s.s.none" />{' '}
          <button type="button" className="underline" onClick={onClear}>
            <Html k="s.s.f.clear" />
          </button>
        </>
      }
      footer={(table) => (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-2 text-xs text-muted-foreground">
          <span>{t('s.s.show', { a: rows.length, b: total })}</span>
          <DataTablePager table={table} label={t('s.s.pg.label')} prev={t('s.s.pg.prev')} next={t('s.s.pg.next')} pageOf={(p, n) => t('s.s.pg.of', { p, n })} />
          <Html k="s.s.foot" />
        </div>
      )}
    />
  );
}
