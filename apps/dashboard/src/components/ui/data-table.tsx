/**
 * Reusable data table on TanStack Table v9, after the shadcn Data Table pattern: column definitions, sortable headers,
 * a `Columns` visibility menu saved to localStorage, row selection for bulk actions, empty and loading states, and
 * client or server pagination. Every table of the dashboard renders through it.
 *
 * Column layout stays in the column `meta`: `className` holds the width and breakpoint classes of both the header and
 * the cells (`hidden w-[96px] lg:table-cell`), so a fixed-layout table never scrolls sideways at its default columns.
 * Pass `layout="auto"` for small tables whose columns size to their content.
 */

import { Fragment, useCallback, useMemo, useState, useSyncExternalStore, type HTMLAttributes, type ReactNode } from 'react';
import { Columns3 } from 'lucide-react';
import {
  columnVisibilityFeature,
  createPaginatedRowModel,
  createSortedRowModel,
  functionalUpdate,
  rowPaginationFeature,
  rowSelectionFeature,
  rowSortingFeature,
  sortFns,
  tableFeatures,
  useTable,
  type Column,
  type ColumnDef,
  type PaginationState,
  type ReactTable,
  type RowData,
  type RowSelectionState,
  type SortingState,
  type Updater,
} from '@tanstack/react-table';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Skeleton } from '@/components/ui/skeleton';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@/components/common/DataTable';
import { MorphIcon } from '@/components/common/MorphIcon';
import { readColumnVisibility, writeColumnVisibility, type ColumnVisibility } from '@/lib/data-table';

export type { ColumnVisibility, RowData };

/** Per-column layout and labels. */
export interface DataTableColumnMeta {
  /** Name in the Columns menu and in the sort button's label. Falls back to the column id. */
  label?: string;
  /** Classes on both the header and the cells: width and breakpoint visibility. */
  className?: string;
  headClassName?: string;
  cellClassName?: string;
  /** Right-aligns the header and the cells (numbers). */
  align?: 'left' | 'right' | 'center';
}

interface DataTableMeta {
  defaultVisibility: ColumnVisibility;
}

export const dataTableFeatures = tableFeatures({
  rowSortingFeature,
  columnVisibilityFeature,
  rowPaginationFeature,
  rowSelectionFeature,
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

/** Checkbox selection for bulk actions. Needs `getRowId`: the set holds row ids. */
export interface DataTableSelection<TData extends RowData> {
  selected: ReadonlySet<string>;
  onChange: (next: Set<string>) => void;
  /** Accessible name of a row's checkbox. */
  rowLabel: (row: TData) => string;
  /** Accessible name of the header checkbox. */
  allLabel: string;
  /** Rows that cannot be picked (their checkbox is disabled). */
  canSelect?: (row: TData) => boolean;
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
  /** A leading checkbox column; picked rows get the selected tint. */
  selection?: DataTableSelection<TData>;
  /** Shown in place of the rows when there are none. */
  empty?: ReactNode;
  /** Skeleton rows in place of the data while it loads. */
  loading?: boolean;
  /** How many skeleton rows `loading` shows. */
  loadingRows?: number;
  /** Above the table, inside the same box: filters, the Columns menu. */
  toolbar?: (table: DataTableInstance<TData>) => ReactNode;
  /** Below the table: counts, pager. */
  footer?: (table: DataTableInstance<TData>) => ReactNode;
  /** Click on a row outside its links and buttons. */
  onRowClick?: (row: TData) => void;
  rowClassName?: string | ((row: TData) => string | undefined);
  /**
   * A row that is a label across every column (a group header such as ACC / Shared / a repo): return its content and
   * the row renders one cell spanning the table instead of its column cells. Return null for an ordinary row.
   */
  fullRow?: (row: TData) => ReactNode;
  /** Content under a row, spanning every column (an expanded detail). Return null while the row is closed. */
  renderSubRow?: (row: TData) => ReactNode;
  /** Extra attributes of a row (`data-row`, `aria-current`). */
  rowProps?: (row: TData) => HTMLAttributes<HTMLTableRowElement> & Record<`data-${string}`, string | undefined>;
  /** `fixed` (default) keeps the column widths of the meta; `auto` sizes them to the content. */
  layout?: 'fixed' | 'auto';
  /** `comfortable` (default) pads multi-line cells; `compact` keeps the 36px rows of dense lists. */
  density?: 'comfortable' | 'compact';
  /** Keeps the header row on screen while a scrolling container moves the rows (pair with `containerClassName`). */
  stickyHeader?: boolean;
  /** Key/value tables label their rows themselves; the header row is then for screen readers only. */
  hideHeader?: boolean;
  className?: string;
  containerClassName?: string;
  'aria-label'?: string;
  'aria-busy'?: boolean;
}

const NO_VISIBILITY: ColumnVisibility = {};
const STORAGE_EVENT = 'acc:data-table-columns';
const SELECT_ID = '__select';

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

/** The leading checkbox column of a table with `selection`. */
function selectColumn<TData extends RowData>(selection: DataTableSelection<TData>): DataTableColumnDef<TData> {
  return {
    id: SELECT_ID,
    enableSorting: false,
    enableHiding: false,
    meta: { className: 'w-9 pr-0' },
    header: ({ table }) => {
      const all = table.getIsAllRowsSelected();
      const some = table.getIsSomeRowsSelected();
      return (
        <Checkbox
          aria-label={selection.allLabel}
          checked={all}
          indeterminate={!all && some}
          disabled={table.getRowCount() === 0}
          onCheckedChange={(on) => table.toggleAllRowsSelected(Boolean(on))}
        />
      );
    },
    cell: ({ row }) => (
      <Checkbox
        aria-label={selection.rowLabel(row.original)}
        checked={row.getIsSelected()}
        disabled={!row.getCanSelect()}
        onCheckedChange={(on) => row.toggleSelected(Boolean(on))}
      />
    ),
  };
}

/** A row click opens the row unless it landed on something that handles clicks itself. */
const INTERACTIVE = 'a, button, input, select, textarea, label, [role="button"], [role="checkbox"], [role="menuitem"], [data-no-row-click]';

const ALIGN = { left: undefined, right: 'text-right', center: 'text-center' } as const;

/** Varied widths so the skeleton reads as text, not as a grid of bars. */
const SKELETON_WIDTHS = ['w-3/4', 'w-1/2', 'w-2/3', 'w-2/5', 'w-5/6'];

export function DataTable<TData extends RowData>({
  columns,
  data,
  getRowId,
  sorting,
  pagination,
  columnVisibility,
  selection,
  empty,
  loading = false,
  loadingRows = 5,
  toolbar,
  footer,
  onRowClick,
  rowClassName,
  fullRow,
  renderSubRow,
  rowProps,
  layout = 'fixed',
  density = 'comfortable',
  stickyHeader = false,
  hideHeader = false,
  className,
  containerClassName,
  'aria-label': ariaLabel,
  'aria-busy': ariaBusy,
}: DataTableProps<TData>) {
  const allColumns = useMemo(() => (selection ? [selectColumn(selection), ...columns] : columns), [columns, selection]);
  const ids = useMemo(() => columnIds(allColumns), [allColumns]);
  const defaults = columnVisibility?.defaults ?? NO_VISIBILITY;
  const [visibility, setVisibility] = useColumnVisibility(columnVisibility?.storageKey, ids, defaults);
  const [localSorting, setLocalSorting] = useState<SortingState>([]);
  const [localPage, setLocalPage] = useState<PaginationState>({ pageIndex: 0, pageSize: pagination?.pageSize ?? 10 });

  const sortingState = sorting?.state ?? localSorting;
  const server = pagination?.mode === 'server' ? pagination : null;
  const paginationState: PaginationState = server ? { pageIndex: server.pageIndex, pageSize: server.pageSize } : localPage;
  const selectionState = useMemo<RowSelectionState>(() => Object.fromEntries([...(selection?.selected ?? [])].map((id) => [id, true])), [selection?.selected]);

  const table = useTable({
    features: dataTableFeatures,
    columns: allColumns as DataTableColumnDef<TData>[],
    data: data as TData[],
    getRowId,
    meta: { defaultVisibility: defaults },
    state: { sorting: sortingState, columnVisibility: visibility, pagination: paginationState, rowSelection: selectionState },
    onSortingChange: (updater) => {
      const next = functionalUpdate(updater, sortingState);
      if (sorting) sorting.onChange(next);
      else setLocalSorting(next);
    },
    manualSorting: Boolean(sorting?.manual),
    enableMultiSort: false,
    onColumnVisibilityChange: setVisibility,
    enableRowSelection: selection ? (row) => selection.canSelect?.(row.original) ?? true : false,
    onRowSelectionChange: (updater) => {
      if (!selection) return;
      const next = functionalUpdate(updater, selectionState);
      selection.onChange(new Set(Object.keys(next).filter((id) => next[id])));
    },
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
  const hasFooter = leaves.some((column) => column.columnDef.footer !== undefined);
  // Multi-line cells get room above and below; a one-line cell keeps the 36px row height of the base table.
  const pad = density === 'comfortable' ? 'py-2 leading-5' : undefined;
  const headSticky = stickyHeader ? 'sticky top-0 z-10' : undefined;

  return (
    <>
      {toolbar?.(table)}
      <Table
        className={cn(layout === 'fixed' && 'table-fixed', className)}
        containerClassName={containerClassName}
        aria-label={ariaLabel}
        aria-busy={ariaBusy ?? (loading || undefined)}
      >
        <TableHeader className={cn(hideHeader && 'sr-only')}>
          {table.getHeaderGroups().map((group) => (
            <TableRow key={group.id} className="hover:bg-transparent">
              {group.headers.map((header) => {
                const meta = header.column.columnDef.meta;
                const sorted = header.column.getIsSorted();
                return (
                  <TableHead
                    key={header.id}
                    colSpan={header.colSpan}
                    aria-sort={sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : undefined}
                    className={cn(headSticky, meta?.className, meta?.headClassName, ALIGN[meta?.align ?? 'left'])}
                  >
                    {header.isPlaceholder ? null : <table.FlexRender header={header} />}
                  </TableHead>
                );
              })}
            </TableRow>
          ))}
        </TableHeader>
        <TableBody>
          {loading
            ? Array.from({ length: loadingRows }, (_, i) => (
                <TableRow key={`skeleton-${i}`} className="hover:bg-transparent" aria-hidden="true">
                  {leaves.map((column, j) => (
                    <TableCell key={column.id} className={cn(pad, column.columnDef.meta?.className, column.columnDef.meta?.cellClassName)}>
                      <Skeleton className={cn('h-3.5', column.id === SELECT_ID ? 'size-4' : SKELETON_WIDTHS[(i + j) % SKELETON_WIDTHS.length])} />
                    </TableCell>
                  ))}
                </TableRow>
              ))
            : null}
          {!loading && rows.length === 0 && empty ? (
            <TableRow className="hover:bg-transparent">
              <TableCell colSpan={leaves.length} className="h-auto px-4 py-8 text-center text-[13px] leading-5 text-muted-foreground">
                {empty}
              </TableCell>
            </TableRow>
          ) : null}
          {loading
            ? null
            : rows.map((row) => {
                const selected = selection ? row.getIsSelected() : false;
                const extra = rowProps?.(row.original);
                const label = fullRow?.(row.original);
                if (label != null && label !== false)
                  return (
                    <TableRow
                      key={row.id}
                      {...extra}
                      className={cn('hover:bg-transparent', typeof rowClassName === 'function' ? rowClassName(row.original) : rowClassName, extra?.className)}
                    >
                      <TableCell colSpan={leaves.length} className={pad}>
                        {label}
                      </TableCell>
                    </TableRow>
                  );
                const sub = renderSubRow?.(row.original);
                return (
                  <Fragment key={row.id}>
                    <TableRow
                      key={row.id}
                      {...extra}
                      data-state={selected ? 'selected' : undefined}
                      className={cn(
                        onRowClick && 'cursor-pointer',
                        selection && 'data-[state=selected]:bg-accent/40',
                        typeof rowClassName === 'function' ? rowClassName(row.original) : rowClassName,
                        extra?.className
                      )}
                      onClick={
                        onRowClick
                          ? (e) => {
                              if (!(e.target as HTMLElement).closest(INTERACTIVE)) onRowClick(row.original);
                            }
                          : extra?.onClick
                      }
                    >
                      {row.getVisibleCells().map((cell) => {
                        const meta = cell.column.columnDef.meta;
                        return (
                          <TableCell key={cell.id} className={cn(pad, meta?.className, meta?.cellClassName, ALIGN[meta?.align ?? 'left'])}>
                            <table.FlexRender cell={cell} />
                          </TableCell>
                        );
                      })}
                    </TableRow>
                    {sub != null && sub !== false ? (
                      <TableRow className="hover:bg-transparent">
                        <TableCell colSpan={leaves.length} className="h-auto p-0 whitespace-normal">
                          {sub}
                        </TableCell>
                      </TableRow>
                    ) : null}
                  </Fragment>
                );
              })}
        </TableBody>
        {hasFooter && !loading ? (
          <TableFooter>
            {table.getFooterGroups().map((group) => (
              <TableRow key={group.id} className="hover:bg-transparent">
                {group.headers.map((header) => {
                  const meta = header.column.columnDef.meta;
                  return (
                    <TableCell key={header.id} colSpan={header.colSpan} className={cn(pad, meta?.className, meta?.cellClassName, ALIGN[meta?.align ?? 'left'])}>
                      {header.isPlaceholder ? null : <table.FlexRender footer={header} />}
                    </TableCell>
                  );
                })}
              </TableRow>
            ))}
          </TableFooter>
        ) : null}
      </Table>
      {footer?.(table)}
    </>
  );
}

/**
 * Header with a sort button: click cycles descending/ascending/off (`sortDescFirst` on the column picks the first
 * direction). The arrow morphs to the current order; screen readers get it from `aria-sort` on the header cell.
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
  return (
    <button
      type="button"
      onClick={column.getToggleSortingHandler()}
      title={title ?? sortLabel}
      className={cn(
        '-mx-1 inline-flex max-w-[calc(100%+0.5rem)] cursor-pointer items-center gap-1 rounded-sm px-1 py-0.5 whitespace-nowrap transition-colors hover:bg-background/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        sorted && 'text-foreground',
        right && 'flex-row-reverse',
        className
      )}
    >
      <span className="truncate">{children}</span>
      <MorphIcon
        n={sorted === 'asc' ? 'sortasc' : sorted === 'desc' ? 'sortdesc' : 'sortnone'}
        className={cn('size-3 shrink-0 transition-opacity', !sorted && 'opacity-50')}
      />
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
