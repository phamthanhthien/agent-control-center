'use client';

import { useRef, useState, type ReactNode } from 'react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@acc/ui/components/tooltip';
import { cn } from '@acc/ui/lib/utils';

/** True when the element, or a `.truncate` child of it, cuts its text with an ellipsis. */
function cutOff(el: HTMLElement | null): boolean {
  if (!el) return true;
  if (el.scrollWidth > el.clientWidth + 1) return true;
  return [...el.querySelectorAll<HTMLElement>('.truncate')].some((c) => c.scrollWidth > c.clientWidth + 1);
}

/**
 * One-line text that ends in an ellipsis when it does not fit, with the full text in a tooltip on hover and focus.
 * By default the tooltip only opens while the text is actually cut; `always` opens it every time, for cells whose
 * hover adds detail (exact duration, start and last activity).
 */
export function HoverText({
  tip,
  children,
  className,
  always = false,
  side = 'top',
}: {
  /** Full text or detail. Mask repo and machine names before passing them, as the cell does. */
  tip: ReactNode;
  children: ReactNode;
  className?: string;
  always?: boolean;
  side?: 'top' | 'bottom' | 'left' | 'right';
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <Tooltip open={open} onOpenChange={(next) => setOpen(next && (always || cutOff(ref.current)))}>
      <TooltipTrigger render={<span ref={ref} className={cn('block min-w-0 truncate', className)} />}>{children}</TooltipTrigger>
      <TooltipContent side={side} className="max-w-[min(32rem,90vw)] break-words whitespace-pre-line">
        {tip}
      </TooltipContent>
    </Tooltip>
  );
}
