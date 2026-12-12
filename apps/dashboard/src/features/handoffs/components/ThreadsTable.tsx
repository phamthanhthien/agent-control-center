import { useMemo, useState } from 'react';
import type { ThreadRow } from '@acc/server-client/browser';
import { Link } from '@tanstack/react-router';
import { Ago } from '@/components/common/Ago';
import { ErrorState } from '@/components/common/ErrorState';
import { PageSkeleton } from '@/components/common/PageSkeleton';
import { R } from '@/components/common/Redact';
import { Button } from '@/components/ui/button';
import { DataTable, DataTableColumnHeader, type DataTableColumnDef, type DataTableFeatures } from '@/components/ui/data-table';
import type { Column } from '@tanstack/react-table';
import { HoverText } from '@/components/common/HoverText';
import { MorphIcon } from '@/components/common/MorphIcon';
import { useI18n } from '@/hooks/useI18n';
import { DASH, DOT } from '@/lib/glyphs';
import { useSessionHandoffQuery } from '@/services/queries/handoffs/useSessionHandoffQuery';
import { toolName } from '../lib/handoff';
import { HandoffCardView } from './HandoffCardView';
import { HandoffChip } from './HandoffChip';
import { Hidden } from './Hidden';
import { ResumeButton } from './ResumeButton';

/** The handoff of the thread a session belongs to, read when the row is opened. */
function ThreadDetail({ row }: { row: ThreadRow }) {
  const query = useSessionHandoffQuery(row.workspace, row.lastSessionId ?? '', row.lastSessionId !== null);
  if (query.isPending) return <PageSkeleton cards={0} rows={2} />;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  return <HandoffCardView card={query.data} showThreads={false} />;
}

const threadKey = (row: ThreadRow) => `${row.workspace}/${row.branch}/${row.spec}`;

/** Goal and next step: one line, the full text on hover (masked while "Redact names" is on). */
function ThreadText({ text }: { text: string | null }) {
  if (!text) return <span className="text-muted-foreground">{DASH}</span>;
  return (
    <HoverText tip={<Hidden>{text}</Hidden>} className="max-w-[22rem]">
      <Hidden>{text}</Hidden>
    </HoverText>
  );
}

/** Sortable thread header; `label` is already translated. */
function ThreadHead({ column, label }: { column: Column<DataTableFeatures, ThreadRow, unknown>; label: string }) {
  return (
    <DataTableColumnHeader column={column} sortLabel={label}>
      {label}
    </DataTableColumnHeader>
  );
}

/** Threads, one row per repo and branch. A row with a session opens its full handoff card below it. */
export function ThreadsTable({ rows, nowMs }: { rows: ThreadRow[]; nowMs: number }) {
  const { t } = useI18n();
  const [openKey, setOpenKey] = useState<string | null>(null);
  const openRow = rows.find((row) => threadKey(row) === openKey && row.lastSessionId !== null) ?? null;
  const columns = useMemo<DataTableColumnDef<ThreadRow>[]>(
    () => [
      {
        id: 'repo',
        accessorFn: (row) => row.workspace,
        header: ({ column }) => <ThreadHead column={column} label={t('d.th.repo')} />,
        cell: ({ row }) => (
          <Link className="hover:underline" to="/workspaces/$id" params={{ id: row.original.workspace }}>
            <R kind="repo">{row.original.workspace}</R>
          </Link>
        ),
        meta: { cellClassName: 'mono text-xs' },
      },
      {
        id: 'branch',
        accessorFn: (row) => row.branch,
        header: ({ column }) => <ThreadHead column={column} label={t('d.th.branch')} />,
        cell: ({ row }) => (
          <>
            {row.original.branch}
            {row.original.spec ? (
              <span className="text-muted-foreground">
                {' '}
                {DOT} {row.original.spec}
              </span>
            ) : null}
          </>
        ),
        meta: { cellClassName: 'mono text-xs' },
      },
      {
        id: 'status',
        enableSorting: false,
        header: () => t('d.th.status'),
        cell: ({ row }) => <HandoffChip status={row.original.status} />,
      },
      {
        id: 'goal',
        enableSorting: false,
        header: () => t('d.th.goal'),
        cell: ({ row }) => <ThreadText text={row.original.goal} />,
        meta: { cellClassName: 'max-w-[22rem] text-[13px]' },
      },
      {
        id: 'next',
        enableSorting: false,
        header: () => t('d.th.next'),
        cell: ({ row }) => <ThreadText text={row.original.next} />,
        meta: { cellClassName: 'max-w-[22rem] text-[13px]' },
      },
      {
        id: 'updated',
        accessorFn: (row) => row.updatedAt,
        sortDescFirst: true,
        header: ({ column }) => <ThreadHead column={column} label={t('d.th.updated')} />,
        cell: ({ row }) => (
          <>
            <Ago iso={row.original.updatedAt} nowMs={nowMs} /> {DOT} {toolName(row.original.tool, row.original.surface)}
          </>
        ),
        meta: { cellClassName: 'text-[13px] whitespace-nowrap text-muted-foreground' },
      },
      {
        id: 'actions',
        enableSorting: false,
        enableHiding: false,
        header: () => <span className="sr-only">{t('m.ws.c.action')}</span>,
        cell: ({ row }) => {
          const key = threadKey(row.original);
          const expanded = openKey === key && row.original.lastSessionId !== null;
          return (
            <span className="flex items-center justify-end gap-1.5 whitespace-nowrap">
              {row.original.lastSessionId ? (
                <Button
                  variant="ghost"
                  size="compact"
                  type="button"
                  aria-expanded={expanded}
                  aria-controls={`thread-${key}`}
                  onClick={() => setOpenKey(expanded ? null : key)}
                >
                  <MorphIcon n={expanded ? 'chevd' : 'chev'} />
                  {t('d.th.details')}
                </Button>
              ) : null}
              <ResumeButton prompt={row.original.resumePrompt} variant="secondary" size="compact" className="whitespace-nowrap" />
            </span>
          );
        },
      },
    ],
    [t, nowMs, openKey]
  );
  return (
    <DataTable
      columns={columns}
      data={rows}
      getRowId={threadKey}
      layout="auto"
      density="compact"
      renderSubRow={(row) =>
        openRow && threadKey(row) === threadKey(openRow) ? (
          <div className="bg-muted/20 p-4" id={`thread-${threadKey(row)}`}>
            <ThreadDetail row={row} />
          </div>
        ) : null
      }
    />
  );
}
