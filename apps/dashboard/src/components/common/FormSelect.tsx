import type { ReactNode } from 'react';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

/** Sentinel for the "any" option (Base UI Select items cannot use ""). */
const EMPTY = '__empty__';

export type FormSelectOption = { value: string; label: ReactNode };

/** Filter select over the shadcn Select (apps/web `FormSelect`). `emptyLabel` adds an "any" option for the value "". */
export function FormSelect({
  id,
  value,
  onValueChange,
  options,
  emptyLabel,
  'aria-label': ariaLabel,
}: {
  id?: string;
  value: string;
  onValueChange: (value: string) => void;
  options: FormSelectOption[];
  emptyLabel?: ReactNode;
  'aria-label'?: string;
}) {
  const allowEmpty = emptyLabel !== undefined;
  const internal = value === '' && allowEmpty ? EMPTY : value;
  const items = [...(allowEmpty ? [{ value: EMPTY, label: emptyLabel }] : []), ...options];
  return (
    <Select
      items={items}
      value={internal || undefined}
      onValueChange={(next) => {
        if (next == null) return;
        const raw = String(next);
        onValueChange(raw === EMPTY ? '' : raw);
      }}
    >
      <SelectTrigger id={id} aria-label={ariaLabel}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {allowEmpty ? <SelectItem value={EMPTY}>{emptyLabel}</SelectItem> : null}
        {options.map((opt) => (
          <SelectItem key={opt.value} value={opt.value}>
            {opt.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
