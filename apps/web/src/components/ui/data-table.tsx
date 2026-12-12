'use client';

/**
 * Reusable data table on TanStack Table v9, after the shadcn Data Table pattern: column definitions, sortable headers,
 * a `Columns` visibility menu saved to localStorage, an empty state, and client or server pagination.
 *
 * Column layout stays in the column `meta`: `className` holds the width and breakpoint classes of both the header and
 * the cells (`hidden w-[96px] lg:table-cell`), so a fixed-layout table never scrolls sideways at its default columns.
 */

import { useCallback, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ChevronsUpDown, Columns3 } from 'lucide-react';
import {
  columnVisibilityFeature,
  createPaginatedRowModel,
  createSortedRowModel,
  functionalUpdate,
  rowPaginationFeature,
  rowSortingFeature,
  sortFns,
  tableFeatures,
  useTable,
  type Column,
  type ColumnDef,
  type PaginationState,
  type ReactTable,
  type RowData,
  type SortingState,
  type Updater,
} from '@tanstack/react-table';
import { Button } from '@acc/ui/components/button';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@acc/ui/components/dropdown-menu';
import { cn } from '@acc/ui/lib/utils';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/common/data-table';
import { readColumnVisibility, writeColumnVisibility, type ColumnVisibility } from '@/lib/data-table';

export type { ColumnVisibility };

/** Per-column layout and labels. */
export interface DataTableColumnMeta {
  /** Name in the Columns menu and in the sort button's label. Falls back to the column id. */
  label?: string;
  /** Classes on both the header and the cells: width and breakpoint visibility. */
  className?: string;
  headClassName?: string;
  cellClassName?: string;
  /** Right-aligns the header and the cells (numbers). */
  align?: 'left' | 'right';
}

interface DataTableMeta {
  defaultVisibility: ColumnVisibility;
}

export const dataTableFeatures = tableFeatures({
  rowSortingFeature,
  columnVisibilityFeature,
  rowPaginationFeature,
  sortedRowModel: createSortedRowModel(),
  paginatedRowModel: createPaginatedRowModel(),
  sortFns,
  columnMeta: {} as DataTableColumnMeta,
  tableMeta: {} as DataTableMeta,
});

export type DataTableFeatures = typeof dataTableFeatures;
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- columns of one table hold values of different types.
export type DataTableColumnDef<TData extends RowData> = ColumnDef<DataTableFeatures, TData, any>;
export type DataTableInstance<TData extends RowData> = ReactTable<DataTableFeatures, TData>;

export type DataTablePagination =
  /** The table pages `data` itself. */
  | { mode: 'client'; pageSize: number }
  /** `data` is one page; the server knows the rest. */
  | { mode: 'server'; pageIndex: number; pageSize: number; rowCount: number; onPageChange: (pageIndex: number) => void };

export interface DataTableSorting {
  state: SortingState;
  onChange: (next: SortingState) => void;
  /** The server orders the rows; the table only shows the state. */
  manual?: boolean;
}

export interface DataTableProps<TData extends RowData> {
  columns: readonly DataTableColumnDef<TData>[];
  data: readonly TData[];
  getRowId?: (row: TData, index: number) => string;
  /** Controlled sorting. Without it the table sorts `data` on the client. */
  sorting?: DataTableSorting;
  /** No pagination when left out. */
  pagination?: DataTablePagination;
  /** `storageKey` saves the Columns menu choice in localStorage. `defaults` hides columns until the user shows them. */
  columnVisibility?: { storageKey?: string; defaults?: ColumnVisibility };
  /** Shown in place of the rows when there are none. */
  empty?: ReactNode;
  /** Above the table, inside the same box: filters, the Columns menu. */
  toolbar?: (table: DataTableInstance<TData>) => ReactNode;
  /** Below the table: counts, pager. */
  footer?: (table: DataTableInstance<TData>) => ReactNode;
  /** Click on a row outside its links and buttons. */
  onRowClick?: (row: TData) => void;
  rowClassName?: string;
  className?: string;
}

const NO_VISIBILITY: ColumnVisibility = {};
const STORAGE_EVENT = 'acc:data-table-columns';

function subscribeStorage(onChange: () => void) {
  window.addEventListener('storage', onChange);
  window.addEventListener(STORAGE_EVENT, onChange);
  return () => {
    window.removeEventListener('storage', onChange);
    window.removeEventListener(STORAGE_EVENT, onChange);
  };
}

function readStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

/**
 * Column visibility kept in localStorage under `key` (in memory without a key). The server render and the hydration
 * pass use the defaults; the saved choice applies right after, so the markup always matches.
 */
function useColumnVisibility(key: string | undefined, ids: readonly string[], defaults: ColumnVisibility) {
  const raw = useSyncExternalStore(
    subscribeStorage,
    () => (key ? readStorage(key) : null),
    () => null
  );
  const [memory, setMemory] = useState<string | null>(null);
  const text = key ? raw : memory;
  const visibility = useMemo(() => readColumnVisibility(text, ids, defaults), [text, ids, defaults]);
  const set = useCallback(
    (updater: Updater<ColumnVisibility>) => {
      const next = writeColumnVisibility(functionalUpdate(updater, visibility), defaults);
      if (!key) return setMemory(next);
      try {
        window.localStorage.setItem(key, next);
      } catch {
        // Private mode or a full quota: the choice lasts until the page reloads.
      }
      window.dispatchEvent(new Event(STORAGE_EVENT));
    },
    [key, visibility, defaults]
  );
  return [visibility, set] as const;
}

function columnIds<TData extends RowData>(columns: readonly DataTableColumnDef<TData>[]): string[] {
  return columns.map((c) => c.id ?? ('accessorKey' in c ? String(c.accessorKey) : '')).filter(Boolean);
}

/** A row click opens the row unless it landed on something that handles clicks itself. */
const INTERACTIVE = 'a, button, input, select, textarea, label, [role="button"], [role="menuitem"], [data-no-row-click]';

export function DataTable<TData extends RowData>({
  columns,
  data,
  getRowId,
  sorting,
  pagination,
  columnVisibility,
  empty,
  toolbar,
  footer,
  onRowClick,
  rowClassName,
  className,
}: DataTableProps<TData>) {
  const ids = useMemo(() => columnIds(columns), [columns]);
  const defaults = columnVisibility?.defaults ?? NO_VISIBILITY;
  const [visibility, setVisibility] = useColumnVisibility(columnVisibility?.storageKey, ids, defaults);
  const [localSorting, setLocalSorting] = useState<SortingState>([]);
  const [localPage, setLocalPage] = useState<PaginationState>({ pageIndex: 0, pageSize: pagination?.pageSize ?? 10 });

  const sortingState = sorting?.state ?? localSorting;
  const server = pagination?.mode === 'server' ? pagination : null;
  const paginationState: PaginationState = server ? { pageIndex: server.pageIndex, pageSize: server.pageSize } : localPage;

  const table = useTable({
    features: dataTableFeatures,
    columns: columns as DataTableColumnDef<TData>[],
    data: data as TData[],
    getRowId,
    meta: { defaultVisibility: defaults },
    state: { sorting: sortingState, columnVisibility: visibility, pagination: paginationState },
    onSortingChange: (updater) => {
      const next = functionalUpdate(updater, sortingState);
      if (sorting) sorting.onChange(next);
      else setLocalSorting(next);
    },
    manualSorting: Boolean(sorting?.manual),
    enableMultiSort: false,
    onColumnVisibilityChange: setVisibility,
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
      <Table className={cn('table-fixed', className)}>
        <TableHeader>
          {table.getHeaderGroups().map((group) => (
            <TableRow key={group.id}>
              {group.headers.map((header) => {
                const meta = header.column.columnDef.meta;
                const sorted = header.column.getIsSorted();
                return (
                  <TableHead
                    key={header.id}
                    colSpan={header.colSpan}
                    aria-sort={sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : undefined}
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

/**
 * Header with a sort button: click cycles descending/ascending/off (`sortDescFirst` on the column picks the first
 * direction). The arrow shows the current order; screen readers get it from `aria-sort` on the header cell.
 */
export function DataTableColumnHeader<TData extends RowData>({
  column,
  children,
  title,
  sortLabel,
  className,
}: {
  column: Column<DataTableFeatures, TData, unknown>;
  children: ReactNode;
  /** Full name on hover when the header shows a short one. */
  title?: string;
  /** Hover text of the sort button when there is no `title`, such as "Sort by Duration". The header text stays its name. */
  sortLabel?: string;
  className?: string;
}) {
  if (!column.getCanSort()) {
    return (
      <span className={cn('inline-flex min-w-0 items-center gap-1', className)} title={title}>
        {children}
      </span>
    );
  }
  const sorted = column.getIsSorted();
  const right = column.columnDef.meta?.align === 'right';
  const Arrow = sorted === 'asc' ? ArrowUp : sorted === 'desc' ? ArrowDown : ChevronsUpDown;
  return (
    <button
      type="button"
      onClick={column.getToggleSortingHandler()}
      title={title ?? sortLabel}
      className={cn(
        '-mx-1 inline-flex max-w-[calc(100%+0.5rem)] cursor-pointer items-center gap-1 rounded-sm px-1 py-0.5 whitespace-nowrap hover:bg-background/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        sorted && 'text-foreground',
        right && 'flex-row-reverse',
        className
      )}
    >
      <span className="truncate">{children}</span>
      <Arrow aria-hidden="true" className={cn('size-3 shrink-0', !sorted && 'opacity-50')} />
    </button>
  );
}

/** The `Columns` menu: one check per column that can be hidden, and a reset to the defaults. */
export function DataTableViewOptions<TData extends RowData>({
  table,
  label = 'Columns',
  title,
  resetLabel = 'Reset',
  hint,
  columnLabel,
  className,
}: {
  table: DataTableInstance<TData>;
  /** Name of a column in the list; defaults to `meta.label`, then the id. */
  columnLabel?: (column: Column<DataTableFeatures, TData, unknown>) => ReactNode;
  label?: ReactNode;
  title?: string;
  resetLabel?: ReactNode;
  /** Small text under the list, such as which columns narrow screens hide. */
  hint?: ReactNode;
  className?: string;
}) {
  const hideable = table.getAllLeafColumns().filter((c) => c.getCanHide());
  if (hideable.length === 0) return null;
  const defaults = table.options.meta?.defaultVisibility ?? NO_VISIBILITY;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button type="button" size="compact" variant="outline" className={className} />}>
        <Columns3 aria-hidden="true" />
        {label}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuGroup>
          {title ? <DropdownMenuLabel>{title}</DropdownMenuLabel> : null}
          {hideable.map((column) => (
            <DropdownMenuCheckboxItem key={column.id} checked={column.getIsVisible()} onCheckedChange={(on) => column.toggleVisibility(Boolean(on))}>
              {columnLabel?.(column) ?? column.columnDef.meta?.label ?? column.id}
            </DropdownMenuCheckboxItem>
          ))}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => table.setColumnVisibility(defaults)}>{resetLabel}</DropdownMenuItem>
        {hint ? <p className="max-w-56 px-2 pt-1 pb-1.5 text-[11px] leading-snug text-muted-foreground">{hint}</p> : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Previous / Page x of y / Next for any pagination mode. Hidden when everything fits on one page. */
export function DataTablePager<TData extends RowData>({
  table,
  label = 'Pages',
  prev = 'Previous',
  next = 'Next',
  pageOf = (p, n) => `Page ${p} of ${n}`,
}: {
  table: DataTableInstance<TData>;
  label?: string;
  prev?: ReactNode;
  next?: ReactNode;
  pageOf?: (page: number, pages: number) => ReactNode;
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
