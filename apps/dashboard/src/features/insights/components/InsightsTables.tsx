import type { InsightsResponse } from '@acc/server-client/browser';
import { useMemo } from 'react';
import { HoverText } from '@/components/common/HoverText';
import { R } from '@/components/common/Redact';
import { DataTable, DataTableColumnHeader, type DataTableColumnDef } from '@/components/ui/data-table';
import { useI18n } from '@/hooks/useI18n';
import { fmtMs } from '../lib/insights-format';
import { numberColumn } from './GroupTable';
import { SectionEmpty } from './InsightsSection';

type TopTool = InsightsResponse['topTools'][number];
type SlowTool = InsightsResponse['slowTools'][number];
type TopFile = InsightsResponse['topFiles'][number];

/** The tool-name column shared by the two tool tables. */
function toolColumn<T extends { tool: string }>(title: string): DataTableColumnDef<T> {
  return {
    id: 'tool',
    accessorFn: (row) => row.tool,
    header: ({ column }) => <DataTableColumnHeader column={column}>{title}</DataTableColumnHeader>,
    cell: ({ row }) => row.original.tool,
    meta: { label: title, cellClassName: 'mono text-xs' },
  };
}

/** Most called tools with their failures. */
export function TopToolsTable({ rows }: { rows: TopTool[] }) {
  const { t } = useI18n();
  const columns = useMemo<DataTableColumnDef<TopTool>[]>(
    () => [
      toolColumn<TopTool>(t('i.c.tool')),
      numberColumn<TopTool>(
        'calls',
        t('i.c.calls'),
        (row) => row.calls,
        (row) => row.calls
      ),
      numberColumn<TopTool>(
        'failures',
        t('i.c.failures'),
        (row) => row.failures,
        (row) => row.failures
      ),
    ],
    [t]
  );
  if (rows.length === 0) return <SectionEmpty />;
  return <DataTable columns={columns} data={rows} getRowId={(row) => row.tool} layout="auto" density="compact" />;
}

/** Slowest tools by average duration, over the calls that reported one. */
export function SlowToolsTable({ rows }: { rows: SlowTool[] }) {
  const { t } = useI18n();
  const columns = useMemo<DataTableColumnDef<SlowTool>[]>(
    () => [
      toolColumn<SlowTool>(t('i.c.tool')),
      numberColumn<SlowTool>(
        'avg',
        t('i.c.avg'),
        (row) => row.avgMs,
        (row) => fmtMs(row.avgMs)
      ),
      numberColumn<SlowTool>(
        'max',
        t('i.c.max'),
        (row) => row.maxMs,
        (row) => fmtMs(row.maxMs)
      ),
      numberColumn<SlowTool>(
        'timed',
        t('i.c.timed'),
        (row) => row.timed,
        (row) => row.timed
      ),
    ],
    [t]
  );
  if (rows.length === 0) return <SectionEmpty />;
  return <DataTable columns={columns} data={rows} getRowId={(row) => row.tool} layout="auto" density="compact" />;
}

/** Most edited files with their repo. Long paths end in an ellipsis and show in full on hover. */
export function TopFilesTable({ rows }: { rows: TopFile[] }) {
  const { t } = useI18n();
  const columns = useMemo<DataTableColumnDef<TopFile>[]>(
    () => [
      {
        id: 'path',
        accessorFn: (row) => row.path,
        header: ({ column }) => <DataTableColumnHeader column={column}>{t('i.c.path')}</DataTableColumnHeader>,
        cell: ({ row }) => <HoverText tip={row.original.path}>{row.original.path}</HoverText>,
        meta: { label: t('i.c.path'), cellClassName: 'mono max-w-[28rem] text-xs' },
      },
      {
        id: 'repo',
        accessorFn: (row) => row.repo,
        header: ({ column }) => <DataTableColumnHeader column={column}>{t('i.c.repo')}</DataTableColumnHeader>,
        cell: ({ row }) => <R kind="repo">{row.original.repo}</R>,
        meta: { label: t('i.c.repo'), cellClassName: 'mono text-xs' },
      },
      numberColumn<TopFile>(
        'edits',
        t('i.c.edits'),
        (row) => row.edits,
        (row) => row.edits
      ),
    ],
    [t]
  );
  if (rows.length === 0) return <SectionEmpty />;
  return <DataTable columns={columns} data={rows} getRowId={(row) => `${row.repo}/${row.path}`} layout="auto" density="compact" />;
}
