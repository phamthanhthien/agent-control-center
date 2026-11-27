import type * as React from 'react';
import { cn } from 'cn';
import { Progress } from './progress';

/**
 * A labelled bar for "used of a budget" figures (bytes of a 4 KB block, calls of a daily limit). The bar turns warm from
 * `warnAt` of the budget and red past it, and the figures are text too, so the state never rests on colour alone.
 */
function UsageMeter({
  label,
  used,
  max,
  unit = '',
  warnAt = 0.9,
  format = (value: number) => String(value),
  className,
  ...props
}: Omit<React.ComponentProps<'div'>, 'children'> & {
  label: React.ReactNode;
  used: number;
  max: number;
  unit?: string;
  /** Share of the budget from which the bar turns warm. */
  warnAt?: number;
  format?: (value: number) => string;
}) {
  const ratio = max > 0 ? used / max : 0;
  const tone = ratio > 1 ? 'bg-destructive' : ratio >= warnAt ? 'bg-amber-500' : 'bg-primary';
  return (
    <div data-slot="usage-meter" data-state={ratio > 1 ? 'over' : ratio >= warnAt ? 'warn' : 'ok'} className={cn('grid gap-1', className)} {...props}>
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="text-foreground">{label}</span>
        <span className="text-muted-foreground tabular-nums">
          {format(used)} / {format(max)}
          {unit}
        </span>
      </div>
      <Progress value={Math.min(used, max)} max={max} aria-label={typeof label === 'string' ? label : undefined} indicatorClassName={tone} />
    </div>
  );
}

export { UsageMeter };
