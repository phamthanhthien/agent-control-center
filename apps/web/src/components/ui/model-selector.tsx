'use client';

import type { ReactNode } from 'react';
import { CheckIcon, ChevronDownIcon } from 'lucide-react';
import { Button } from '@acc/ui/components/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@acc/ui/components/dropdown-menu';
import { cn } from '@acc/ui/lib/utils';

/**
 * The two-menu model selector of AI Elements' chat: a pill for the model and a pill for the effort, side by side in the composer
 * bar. Both are the same small menu with a check on the chosen row; ACC's DropdownMenu (Base UI) does the keyboard and focus work.
 */

export interface SelectorOption {
  value: string;
  label: ReactNode;
  /** A second line under the label, in the menu only. */
  hint?: ReactNode;
  /** Small tags after the label (`300k`, `fast`). */
  tags?: string[];
  /** Shown on hover: the exact id. */
  title?: string;
}

export interface PillSelectProps {
  value: string;
  options: SelectorOption[];
  onValueChange: (value: string) => void;
  /** The name of the menu for screen readers: "Model", "Effort". */
  label: string;
  /** Text before the chosen label on the pill: `Effort` in "Effort Medium". */
  prefix?: ReactNode;
  icon?: ReactNode;
  disabled?: boolean;
  className?: string;
  /** Extra attributes for tests and styling hooks, set on the pill. */
  'data-selector'?: string;
}

function Tags({ tags }: { tags?: string[] }) {
  if (!tags?.length) return null;
  return (
    <>
      {tags.map((tag) => (
        <span key={tag} className="shrink-0 rounded bg-muted px-1 py-px text-[10px] leading-4 text-muted-foreground">
          {tag}
        </span>
      ))}
    </>
  );
}

export function PillSelect({ value, options, onValueChange, label, prefix, icon, disabled, className, ...rest }: PillSelectProps) {
  const chosen = options.find((o) => o.value === value) ?? options[0];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="compact"
            disabled={disabled || options.length === 0}
            aria-label={label}
            title={chosen?.title}
            data-slot="pill-select"
            data-selector={rest['data-selector']}
            data-value={chosen?.value}
            className={cn('h-7 max-w-48 min-w-0 gap-1 rounded-full px-2.5 text-[12px] font-normal text-muted-foreground hover:text-foreground', className)}
          />
        }
      >
        {icon}
        {prefix ? <span className="shrink-0 text-muted-foreground">{prefix}</span> : null}
        <span className="min-w-0 truncate font-medium text-foreground">{chosen?.label}</span>
        <ChevronDownIcon className="size-3.5 shrink-0 opacity-60" />
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="end" className="max-h-80 w-auto max-w-[min(28rem,calc(100vw-2rem))] min-w-44 overflow-y-auto">
        {options.map((o) => (
          <DropdownMenuItem key={o.value} onClick={() => onValueChange(o.value)} title={o.title} data-option={o.value} className="items-start">
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="flex min-w-0 items-center gap-1.5">
                <span className="truncate">{o.label}</span>
                <Tags tags={o.tags} />
              </span>
              {o.hint ? <span className="text-[11px] whitespace-normal text-muted-foreground">{o.hint}</span> : null}
            </span>
            {o.value === chosen?.value ? <CheckIcon className="mt-0.5 size-4" /> : <span className="size-4" aria-hidden />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The Model pill: the readable name of the chosen model. */
export function ModelSelector(props: Omit<PillSelectProps, 'data-selector'>) {
  return <PillSelect {...props} data-selector="model" />;
}

/** The Effort pill: "Effort Medium". Render it only when the chosen model has more than one level. */
export function EffortSelector(props: Omit<PillSelectProps, 'data-selector'>) {
  return <PillSelect {...props} data-selector="effort" />;
}
