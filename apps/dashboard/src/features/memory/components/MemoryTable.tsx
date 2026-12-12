import { useMemo, type ReactNode } from 'react';
import type { MemoryListResponse, MemoryRow } from '@acc/server-client/browser';
import { Link, useNavigate } from '@tanstack/react-router';
import { Ago } from '@/components/common/Ago';
import { R } from '@/components/common/Redact';
import { DataTable, DataTablePager, type DataTableColumnDef } from '@/components/ui/data-table';
import { useI18n } from '@/hooks/useI18n';
import { MemoryFlags, MemoryStatusChip, MemoryTypeChip } from './MemoryChips';

/** The memory list: text, type, repo, status, how often agents were handed it, and when it changed. */
export function MemoryTable({
  data,
  onPage,
  onClear,
  toolbar,
}: {
  data: MemoryListResponse;
  onPage: (page: number) => void;
  onClear: () => void;
  toolbar: ReactNode;
}) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const columns = useMemo<DataTableColumnDef<MemoryRow>[]>(
    () => [
      {
        id: 'text',
        header: () => t('d.mem.c.text'),
        meta: { cellClassName: 'max-w-[56ch] whitespace-normal' },
        cell: ({ row }) => (
          <>
            <Link
              className="hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              to="/memory/$id"
              params={{ id: row.original.id }}
            >
              {row.original.text}
            </Link>
            <MemoryFlags row={row.original} />
          </>
        ),
      },
      { id: 'type', header: () => t('d.mem.c.type'), cell: ({ row }) => <MemoryTypeChip type={row.original.type} /> },
      {
        id: 'repo',
        header: () => t('d.mem.c.repo'),
        meta: { cellClassName: 'mono text-xs whitespace-nowrap' },
        cell: ({ row }) =>
          row.original.scope === 'global' || !row.original.originWorkspace ? (
            <span className="text-muted-foreground">{t('d.mem.scope.global')}</span>
          ) : (
            <R kind="repo">{row.original.originWorkspace}</R>
          ),
      },
      { id: 'status', header: () => t('d.mem.c.status'), cell: ({ row }) => <MemoryStatusChip status={row.original.status} /> },
      {
        id: 'used',
        header: () => t('d.mem.c.used'),
        meta: { align: 'right', cellClassName: 'mono text-xs' },
        cell: ({ row }) => data.usage[row.original.id]?.total ?? 0,
      },
      {
        id: 'updated',
        header: () => t('d.mem.c.updated'),
        meta: { cellClassName: 'whitespace-nowrap text-muted-foreground' },
        cell: ({ row }) => <Ago iso={row.original.updatedAt} nowMs={data.nowMs} />,
      },
    ],
    [t, data.usage, data.nowMs]
  );
  return (
    <DataTable
      columns={columns}
      data={data.rows}
      getRowId={(row) => row.id}
      pagination={{ mode: 'server', pageIndex: data.page - 1, pageSize: data.pageSize, rowCount: data.total, onPageChange: (index) => onPage(index + 1) }}
      rowClassName="hover:bg-accent/50"
      onRowClick={(row) => void navigate({ to: '/memory/$id', params: { id: row.id } })}
      toolbar={() => toolbar}
      empty={
        <>
          {t('d.mem.none')}{' '}
          <button type="button" className="underline" onClick={onClear}>
            {t('s.s.f.clear')}
          </button>
        </>
      }
      footer={(table) => (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-2 text-xs text-muted-foreground">
          <span>{t('d.mem.show', { a: data.rows.length, b: data.total })}</span>
          <DataTablePager table={table} label={t('s.s.pg.label')} prev={t('s.s.pg.prev')} next={t('s.s.pg.next')} pageOf={(p, n) => t('s.s.pg.of', { p, n })} />
        </div>
      )}
    />
  );
}
