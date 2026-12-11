import type { ReactNode } from 'react';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { cn } from '@/lib/utils';

export type SegmentedOption = { value: string; label: ReactNode; disabled?: boolean; id?: string };

/** Segmented control over ToggleGroup: a muted track with the selected option as a pill (apps/web `Segmented`). */
export function Segmented({
  value,
  onValueChange,
  options,
  className,
  'aria-label': ariaLabel,
  role = 'group',
}: {
  value: string;
  onValueChange: (value: string) => void;
  options: SegmentedOption[];
  className?: string;
  'aria-label'?: string;
  role?: 'group' | 'tablist';
}) {
  return (
    <ToggleGroup
      value={[value]}
      onValueChange={(next) => {
        const picked = Array.isArray(next) ? next[0] : next;
        if (picked) onValueChange(String(picked));
      }}
      variant="outline"
      size="sm"
      spacing={0}
      className={cn('inline-flex rounded-md border bg-muted p-0.5 text-[13px]', className)}
      aria-label={ariaLabel}
      role={role}
    >
      {options.map((opt) => (
        <ToggleGroupItem
          key={opt.value}
          id={opt.id}
          value={opt.value}
          disabled={opt.disabled}
          aria-pressed={value === opt.value}
          aria-selected={role === 'tablist' ? value === opt.value : undefined}
          role={role === 'tablist' ? 'tab' : undefined}
          className={cn(
            'h-7 min-w-max flex-1 rounded-sm border-0 bg-transparent px-3 text-[13px] whitespace-nowrap text-muted-foreground shadow-none data-[pressed]:bg-background data-[pressed]:font-medium data-[pressed]:text-foreground data-[pressed]:shadow-sm group-data-horizontal/toggle-group:data-[spacing=0]:first:rounded-l-sm group-data-horizontal/toggle-group:data-[spacing=0]:last:rounded-r-sm group-data-horizontal/toggle-group:data-[spacing=0]:data-[variant=outline]:first:border-l-0',
            value === opt.value && 'bg-background font-medium text-foreground shadow-sm'
          )}
        >
          {opt.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
