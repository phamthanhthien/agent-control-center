import type { RowData, Column } from '@tanstack/react-table';
import { DataTableColumnHeader, type DataTableFeatures } from '@/components/ui/data-table';
import { L } from '@/hooks/useT';
import { S } from '@/lib/i18n/sessions';
import { useS } from '@/components/common/SessionsCommon';

/** Sortable header of a sessions-dictionary label (`k`), with "Sort by …" on hover. Any row type. */
export function LabelSortHead<TData extends RowData>({ column, k }: { column: Column<DataTableFeatures, TData, unknown>; k: string }) {
  const s = useS();
  return (
    <DataTableColumnHeader column={column} sortLabel={s('s.sort.by', { c: s(k) })}>
      <L t={S[k]!} />
    </DataTableColumnHeader>
  );
}
