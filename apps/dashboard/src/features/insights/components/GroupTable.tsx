import type { InsightsResponse } from '@acc/server-client/browser';
import { useMemo, type ReactNode } from 'react';
import type { RowData } from '@tanstack/react-table';
import { DataTable, DataTableColumnHeader, type DataTableColumnDef } from '@/components/ui/data-table';
import { useI18n } from '@/hooks/useI18n';
import { DASH } from '@/lib/glyphs';
import { formatCost, formatTokens } from '@/lib/usage-range';
import { percent } from '../lib/insights-format';
import { SectionEmpty } from './InsightsSection';

type Group = InsightsResponse['byDay'][number];

/** A token total, or "not reported" when the tool sent none. Never a zero in its place. */
export function Tokens({ value }: { value: number | null }) {
  const { t } = useI18n();
  const text = formatTokens(value);
  return text === null ? (
    <span className="text-muted-foreground italic" title={t('i.nr.tip')}>
      {t('i.nr')}
    </span>
  ) : (
    <span className="mono">{text}</span>
  );
}

/** Right-aligned numeric column, sortable on `value`. Nulls ("not reported") sort below every real number. */
export function numberColumn<T extends RowData>(
  id: string,
  title: string,
  value: (row: T) => number | null,
  show: (row: T) => ReactNode,
  mono = true
): DataTableColumnDef<T> {
  return {
    id,
    accessorFn: (row) => value(row) ?? -1,
    header: ({ column }) => <DataTableColumnHeader column={column}>{title}</DataTableColumnHeader>,
    cell: ({ row }) => show(row.original),
    meta: { label: title, align: 'right', cellClassName: mono ? 'mono' : undefined },
  };
}

/** Sessions, turns, calls, failures, edits, tokens, cost and peak context of each group (day, agent or repo). */
export function GroupTable({ rows, label, cell }: { rows: Group[]; label: string; cell: (row: Group) => ReactNode }) {
  const { t } = useI18n();
  const showCost = rows.some((row) => row.cost !== null);
  const columns = useMemo<DataTableColumnDef<Group>[]>(
    () => [
      {
        id: 'key',
        accessorFn: (row) => row.key,
        header: ({ column }) => <DataTableColumnHeader column={column}>{label}</DataTableColumnHeader>,
        cell: ({ row }) => cell(row.original),
        meta: { label },
      },
      numberColumn<Group>(
        'sessions',
        t('i.c.sessions'),
        (row) => row.sessions,
        (row) => row.sessions
      ),
      numberColumn<Group>(
        'turns',
        t('i.c.turns'),
        (row) => row.turns,
        (row) => row.turns
      ),
      numberColumn<Group>(
        'calls',
        t('i.c.calls'),
        (row) => row.toolCalls,
        (row) => row.toolCalls
      ),
      numberColumn<Group>(
        'fail',
        t('i.c.fail'),
        (row) => row.failureRate,
        (row) => percent(row.failureRate)
      ),
      numberColumn<Group>(
        'edits',
        t('i.c.edits'),
        (row) => row.edits,
        (row) => row.edits
      ),
      numberColumn<Group>(
        'tokens',
        t('i.c.tokens'),
        (row) => row.tokens,
        (row) => <Tokens value={row.tokens} />,
        false
      ),
      // Cost holds one amount per currency, so it has no single order to sort by.
      ...(showCost
        ? [
            {
              id: 'cost',
              enableSorting: false,
              header: t('i.c.cost'),
              cell: ({ row }) => (row.original.cost ? formatCost(row.original.cost) : DASH),
              meta: { label: t('i.c.cost'), align: 'right', cellClassName: 'mono' },
            } satisfies DataTableColumnDef<Group>,
          ]
        : []),
      numberColumn<Group>(
        'peak',
        t('i.c.peak'),
        (row) => row.peakContextPct,
        (row) => (row.peakContextPct === null ? DASH : `${row.peakContextPct}%`)
      ),
    ],
    [t, label, cell, showCost]
  );
  if (rows.length === 0) return <SectionEmpty />;
  return <DataTable columns={columns} data={rows} getRowId={(row) => row.key} layout="auto" density="compact" />;
}
