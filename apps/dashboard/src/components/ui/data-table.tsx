/**
 * Data table on TanStack Table v9, after the shadcn Data Table pattern and the DataTable of apps/web (develop):
 * column definitions with layout in `meta`, an empty state, a toolbar and footer slot, and client or server pagination.
 * The column visibility menu of apps/web is left for a later PR (packages/ui has no checkbox menu item yet).
 */

import { useState, type ReactNode } from 'react';
import {
  columnVisibilityFeature,
  createPaginatedRowModel,
  functionalUpdate,
  rowPaginationFeature,
  tableFeatures,
  useTable,
  type ColumnDef,
  type PaginationState,
  type ReactTable,
  type RowData,
} from '@tanstack/react-table';
import { Button } from './button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './table';
import { cn } from '@/lib/utils';

/** Per-column layout. */
export interface DataTableColumnMeta {
  /** Classes on both the header and the cells: width and breakpoint visibility. */
  className?: string;
  headClassName?: string;
  cellClassName?: string;
  /** Right-aligns the header and the cells (numbers). */
  align?: 'left' | 'right';
}

export const dataTableFeatures = tableFeatures({
  rowPaginationFeature,
  columnVisibilityFeature,
  paginatedRowModel: createPaginatedRowModel(),
  columnMeta: {} as DataTableColumnMeta,
});

export type DataTableFeatures = typeof dataTableFeatures;
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- columns of one table hold values of different types.
export type DataTableColumnDef<TData extends RowData> = ColumnDef<DataTableFeatures, TData, any>;
export type DataTableInstance<TData extends RowData> = ReactTable<DataTableFeatures, TData>;

export type DataTablePagination =
  /** The table pages `data` itself. */
  | { mode: 'client'; pageSize: number }
  /** `data` is one page; the server knows the rest. `pageIndex` is zero-based. */
  | { mode: 'server'; pageIndex: number; pageSize: number; rowCount: number; onPageChange: (pageIndex: number) => void };

export interface DataTableProps<TData extends RowData> {
  columns: readonly DataTableColumnDef<TData>[];
  data: readonly TData[];
  getRowId?: (row: TData, index: number) => string;
  /** No pagination when left out. */
  pagination?: DataTablePagination;
  /** Shown in place of the rows when there are none. */
  empty?: ReactNode;
  toolbar?: (table: DataTableInstance<TData>) => ReactNode;
  footer?: (table: DataTableInstance<TData>) => ReactNode;
  /** Click on a row outside its links and buttons. */
  onRowClick?: (row: TData) => void;
  rowClassName?: string;
  className?: string;
}

/** A row click opens the row unless it landed on something that handles clicks itself. */
const INTERACTIVE = 'a, button, input, select, textarea, label, [role="button"], [role="menuitem"], [data-no-row-click]';

export function DataTable<TData extends RowData>({
  columns,
  data,
  getRowId,
  pagination,
  empty,
  toolbar,
  footer,
  onRowClick,
  rowClassName,
  className,
}: DataTableProps<TData>) {
  const [localPage, setLocalPage] = useState<PaginationState>({ pageIndex: 0, pageSize: pagination?.pageSize ?? 10 });
  const server = pagination?.mode === 'server' ? pagination : null;
  const paginationState: PaginationState = server ? { pageIndex: server.pageIndex, pageSize: server.pageSize } : localPage;

  const table = useTable({
    features: dataTableFeatures,
    columns: columns as DataTableColumnDef<TData>[],
    data: data as TData[],
    getRowId,
    state: { pagination: paginationState },
    // Without pagination every row shows; server pages are already cut.
    manualPagination: !pagination || Boolean(server),
    rowCount: server?.rowCount,
    autoResetPageIndex: false,
    onPaginationChange: (updater) => {
      const next = functionalUpdate(updater, paginationState);
      if (server) server.onPageChange(next.pageIndex);
      else setLocalPage(next);
    },
  });

  const rows = table.getRowModel().rows;
  const leaves = table.getVisibleLeafColumns();

  return (
    <>
      {toolbar?.(table)}
      <Table className={className}>
        <TableHeader>
          {table.getHeaderGroups().map((group) => (
            <TableRow key={group.id}>
              {group.headers.map((header) => {
                const meta = header.column.columnDef.meta;
                return (
                  <TableHead
                    key={header.id}
                    colSpan={header.colSpan}
                    className={cn(meta?.className, meta?.headClassName, meta?.align === 'right' && 'text-right')}
                  >
                    {header.isPlaceholder ? null : <table.FlexRender header={header} />}
                  </TableHead>
                );
              })}
            </TableRow>
          ))}
        </TableHeader>
        <TableBody>
          {rows.length === 0 && empty ? (
            <TableRow className="hover:bg-transparent">
              <TableCell colSpan={leaves.length} className="h-auto px-4 py-8 text-center text-[13px] text-muted-foreground">
                {empty}
              </TableCell>
            </TableRow>
          ) : null}
          {rows.map((row) => (
            <TableRow
              key={row.id}
              className={cn(onRowClick && 'cursor-pointer', rowClassName)}
              onClick={
                onRowClick
                  ? (e) => {
                      if (!(e.target as HTMLElement).closest(INTERACTIVE)) onRowClick(row.original);
                    }
                  : undefined
              }
            >
              {row.getVisibleCells().map((cell) => {
                const meta = cell.column.columnDef.meta;
                return (
                  <TableCell key={cell.id} className={cn(meta?.className, meta?.cellClassName, meta?.align === 'right' && 'text-right')}>
                    <table.FlexRender cell={cell} />
                  </TableCell>
                );
              })}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {footer?.(table)}
    </>
  );
}

/** Previous / Page x of y / Next for any pagination mode. Hidden when everything fits on one page. */
export function DataTablePager<TData extends RowData>({
  table,
  label,
  prev,
  next,
  pageOf,
}: {
  table: DataTableInstance<TData>;
  label: string;
  prev: ReactNode;
  next: ReactNode;
  pageOf: (page: number, pages: number) => ReactNode;
}) {
  const pages = table.getPageCount();
  if (pages <= 1) return null;
  return (
    <nav className="flex items-center gap-2" aria-label={label}>
      <Button type="button" size="compact" variant="secondary" disabled={!table.getCanPreviousPage()} onClick={() => table.previousPage()}>
        {prev}
      </Button>
      <span className="whitespace-nowrap tabular-nums">{pageOf(table.state.pagination.pageIndex + 1, pages)}</span>
      <Button type="button" size="compact" variant="secondary" disabled={!table.getCanNextPage()} onClick={() => table.nextPage()}>
        {next}
      </Button>
    </nav>
  );
}
