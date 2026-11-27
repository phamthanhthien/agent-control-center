'use client';

import type { ComponentProps } from 'react';
import { Button } from '@acc/ui/components/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@acc/ui/components/tooltip';

type SoonButtonProps = Omit<ComponentProps<typeof Button>, 'disabled'> & {
  /** Shown in a tooltip — `title` on a disabled button is not keyboard-reachable. */
  hint: string;
};

/**
 * Disabled "coming later" control with a real tooltip (audit B9).
 * The span wrapper keeps the tooltip working while the button is disabled.
 */
export function SoonButton({ hint, children, variant = 'secondary', ...props }: SoonButtonProps) {
  return (
    <Tooltip>
      <TooltipTrigger render={<span className="inline-flex" />}>
        <Button type="button" variant={variant} disabled aria-disabled="true" {...props}>
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{hint}</TooltipContent>
    </Tooltip>
  );
}
