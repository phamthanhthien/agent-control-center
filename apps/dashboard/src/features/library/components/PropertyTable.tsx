import type { ReactNode } from 'react';
import { DataTable, type DataTableColumnDef } from '@/components/ui/data-table';

/** One frontmatter key of a rule or skill: the key, its value here, and what the key means. */
export interface PropertyRow {
  key: string;
  value: ReactNode;
  /** Text style of this value (mono for ids, text-xs for long text); the cell itself is shared. */
  valueClassName?: string;
  meaning: ReactNode;
}

const PROPERTY_COLUMNS: DataTableColumnDef<PropertyRow>[] = [
  {
    id: 'key',
    enableSorting: false,
    header: 'Key',
    cell: ({ row }) => row.original.key,
    meta: { className: 'w-40', cellClassName: 'mono text-xs text-muted-foreground' },
  },
  {
    id: 'value',
    enableSorting: false,
    header: 'Value',
    cell: ({ row }) => (row.original.valueClassName ? <span className={row.original.valueClassName}>{row.original.value}</span> : row.original.value),
  },
  { id: 'meaning', enableSorting: false, header: 'Meaning', cell: ({ row }) => row.original.meaning, meta: { cellClassName: 'text-xs text-muted-foreground' } },
];

/** The Key / Value / Meaning table of the rule and skill detail pages. Rows keep the frontmatter order. */
export function PropertyTable({ rows }: { rows: readonly PropertyRow[] }) {
  return <DataTable layout="auto" columns={PROPERTY_COLUMNS} data={rows} getRowId={(row) => row.key} />;
}
