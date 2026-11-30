'use client';

import type { ReactNode } from 'react';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@acc/ui/components/select';
import { cn } from '@acc/ui/lib/utils';

/** Sentinel for empty / "any" options (Base UI Select items cannot use ""). */
export const FORM_SELECT_EMPTY = '__empty__';

export type FormSelectOption = { value: string; label: ReactNode; disabled?: boolean };

/**
 * One reusable select over shadcn Select, matching legacy `.inp` / `.fld` filter selects.
 * Pass `allowEmpty` when the old `<option value="">` pattern is needed.
 */
export function FormSelect({
  id,
  value,
  onValueChange,
  options,
  placeholder,
  allowEmpty = false,
  emptyLabel = '—',
  emptyValue = '',
  className,
  triggerClassName,
  size = 'default',
  disabled,
  'aria-label': ariaLabel,
}: {
  id?: string;
  value: string;
  onValueChange: (value: string) => void;
  options: FormSelectOption[];
  placeholder?: string;
  allowEmpty?: boolean;
  emptyLabel?: ReactNode;
  /** External value that maps to the empty sentinel (default `""`). */
  emptyValue?: string;
  className?: string;
  triggerClassName?: string;
  size?: 'sm' | 'default';
  disabled?: boolean;
  'aria-label'?: string;
}) {
  const internal = value === emptyValue && allowEmpty ? FORM_SELECT_EMPTY : value;
  // `items` lets Base UI resolve the label of the selected value, so the sentinel never shows as text.
  const items = [...(allowEmpty ? [{ value: FORM_SELECT_EMPTY, label: emptyLabel }] : []), ...options.map((opt) => ({ value: opt.value, label: opt.label }))];
  return (
    <Select
      items={items}
      value={internal || undefined}
      onValueChange={(next) => {
        if (next == null) return;
        const raw = String(next);
        onValueChange(raw === FORM_SELECT_EMPTY ? emptyValue : raw);
      }}
      disabled={disabled}
    >
      <SelectTrigger id={id} size={size} className={cn(triggerClassName)} aria-label={ariaLabel}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent className={className}>
        {allowEmpty ? <SelectItem value={FORM_SELECT_EMPTY}>{emptyLabel}</SelectItem> : null}
        {options.map((opt) => (
          <SelectItem key={opt.value} value={opt.value} disabled={opt.disabled}>
            {opt.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
